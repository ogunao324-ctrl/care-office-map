"use client";

/**
 * 画面全体
 *
 * 6つの見方を上のタブで切り替える（「さがす」以外のタブにも事業所の検索窓がある。選ぶと「さがす」で詳細を開く）。地図は共通で、見方ごとに描くものが変わる。
 *  - 事業所をさがす：検索・絞り込み → 地図 → 自社から近い順の一覧（詳細に「営業の記録」）
 *  - 営業　　　　　：ケアマネ・相談員への営業の記録を全員で共有。予定・しばらく連絡なし・まだの一覧、地図は連絡の状態で色分け
 *  - 需要と競合　　：500m 四方のマスを「事業所の足りなさ」か「人数」で色分けし、足りない町を並べる
 *  - 競合の動き　　：期間内に新しく載った／載らなくなった事業所と、数の推移
 *  - 法人の勢力　　：事業所を法人ごとにまとめ、事業所の多い法人・法人の種類・大手の強さを出す
 *  - 体制比較　　　：公表ページ（事業所の詳細）の職員・利用者・加算を、範囲内の同じサービスで比べる
 *  需要と競合には「営業先のおすすめ」（足りない場所の居宅介護支援・相談支援）も出す
 *
 * スマホ：上に操作、その下に地図、残りが一覧などの中身。
 * PC（幅1024px〜）：地図を画面いっぱいに敷き、左にすりガラスのパネル（見出し・タブ・検索・中身）、
 * 上に絞り込みの札を浮かせる。地図にはパネルに隠れる分（insets）を渡し、見えている部分に寄せさせる。
 *
 * データ（どれも GitHub Actions が作って public/data/ に置く）
 *  - offices.json … 今の事業所（scripts/update-data.ts）
 *  - areas.json   … 国勢調査の人口（scripts/update-population.ts）。「需要と競合」を開いたときに読む
 *  - history.json … 過去の公表データ（scripts/update-history.ts）。お知らせに使うので最初に裏で読む
 *  - details.json … 公表ページの詳細（scripts/update-details.ts）。詳細欄・体制比較・営業先で使うので裏で読む
 * 営業の記録だけはサーバー（/api/sales、保存先は Redis）から読み書きする（useSales.ts）。
 */

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ALERT_CATEGORIES, ALERT_RADIUS_KM, DEFAULT_RADIUS, GAP_RADIUS_KM, MAX_KM, RADII } from "@/config";
import {
  computeGap,
  COUNT_COLORS,
  countBreaks,
  DEMAND_LABEL,
  shortageRanking,
  shortageStep,
  type AreaData,
  type DemandBase,
} from "@/lib/areas";
import { periodChanges, ymLabel, type Change, type HistoryData } from "@/lib/history";
import { meshCodeAt } from "@/lib/mesh";
import { CATEGORIES, categoryColor, categoryRecord, digitsOnly, distanceKm, type CategoryId, type OfficeData } from "@/lib/offices";
import { corpKeyOf, corpLandscape } from "@/lib/corps";
import {
  COMPARE_CATS,
  detailOf,
  isStale,
  METRIC_LABEL,
  metricOf,
  metricsFor,
  rankOf,
  usersOf,
  type CompareCat,
  type DetailsData,
  type MetricId,
} from "@/lib/details";
import { searchKey } from "@/lib/search-text";
import { officeNos, STATUS_INFO, statusOf, summarize, todayIso } from "@/lib/sales";
import { GapPanel, type ColorMode } from "./GapPanel";
import type { CellOverlay, MapInsets, MapPoint } from "./OfficeMap";
import { AboutData, OfficeRow, type RankFor, type Row } from "./OfficeList";
import { ComparePanel, type CompareItem } from "./ComparePanel";
import { CorpPanel } from "./CorpPanel";
import { SearchJump } from "./SearchJump";
import { SalesPanel, sortSales, type SalesItem, type SalesSort } from "./SalesPanel";
import { downloadCsv, SALES_TARGETS, SalesBoard, salesOffices, type SalesTargetCat, type SalesView } from "./SalesBoard";
import { LogPage } from "./LogPage";
import { ShareApp } from "./ShareApp";
import { isSearchTarget } from "@/lib/search-target";
import { SalesLog } from "./SalesLog";
import { SalesContext, useSalesStore, type RecordRequest, type SalesApi } from "./useSales";
import { RecordPage } from "./RecordPage";
import { TrendPanel } from "./TrendPanel";
import { ACT, lighten, NavLink, Note, PickChips } from "./ui";

const OfficeMap = dynamic(() => import("./OfficeMap").then((m) => m.OfficeMap), {
  ssr: false,
  loading: () => <div className="shimmer h-full w-full rounded-[1.25rem] lg:rounded-none" />,
});

const PAGE = 150;
/** 初期値を5kmに変えたとき（2026-12-05）に名前を変えて、前の選択を一度だけ忘れる */
const RADIUS_KEY = "care-office-map:radius2";
const ALL_ON: Record<CategoryId, boolean> = categoryRecord(true);

type Mode = "list" | "sales" | "gap" | "trend" | "corp" | "compete";
/**
 * 大きなタブは「さがす」「営業マップ」の2つだけ。ほかの分析はほとんど使わないので
 * 「その他の分析」に畳む（2026-12-05、ユーザーの指示）。「|」は2行に折れるときの区切り
 */
const MODES: { id: Mode; label: string; main?: boolean }[] = [
  // 営業マップを左、さがすを右（2026-12-08、ユーザーの指示）
  { id: "sales", label: "営業マップ", main: true },
  { id: "list", label: "さがす", main: true },
  { id: "gap", label: "需要と|競合" },
  { id: "trend", label: "競合の|動き" },
  { id: "corp", label: "法人の|勢力" },
  { id: "compete", label: "体制|比較" },
];
const MAIN_MODES = MODES.filter((m) => m.main);
const EXTRA_MODES = MODES.filter((m) => !m.main);
const modeName = (m: Mode) => MODES.find((x) => x.id === m)?.label.replace("|", "") ?? "";

/** 需要と競合で選んだサービスが足りないとき、紹介をもらいに行く先（営業先）の種類 */
const SALES_TARGET: Partial<Record<CategoryId, CategoryId>> = { hh: "cm", vn: "cm", dv: "cs" };

const PERIODS = [
  { value: 6, label: "半年" },
  { value: 12, label: "1年" },
  { value: 36, label: "3年" },
  { value: 600, label: "全期間" },
];

const GAP_CATEGORIES = CATEGORIES.filter((c) => c.id !== "ot");

const NO_INSETS: MapInsets = { top: 0, right: 0, bottom: 0, left: 0 };
/** 地図の外枠（スマホでは角を丸めて浮かせる。PCでは画面いっぱい） */
/*
 * スマホでは、画面全体を1枚の縦スクロールにして、地図を上に貼り付ける（高さは画面の約3分の1）。
 * 一覧はその下を流れる。地図の高さ max(14rem,36dvh) は Tailwind の文字列として
 * この下の className と globals.css の scroll-margin-top に直接書いてあるので、変えるときは全部そろえる。
 */
const MAP_FRAME = "rounded-[1.25rem] border border-white/80 shadow-[var(--shadow-float)] lg:rounded-none lg:border-0 lg:shadow-none";

/**
 * PC で地図に重なっているパネルの分を測る（スマホでは重ならないので 0）
 */
function useMapInsets() {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const [insets, setInsets] = useState<MapInsets>(NO_INSETS);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const measure = () => {
      const p = panelRef.current?.getBoundingClientRect();
      const b = barRef.current?.getBoundingClientRect();
      const next = mq.matches && p && b ? { top: Math.round(b.bottom), right: 0, bottom: 0, left: Math.round(p.right) } : NO_INSETS;
      setInsets((cur) => (cur.top === next.top && cur.left === next.left ? cur : next));
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (panelRef.current) ro?.observe(panelRef.current);
    if (barRef.current) ro?.observe(barRef.current);
    mq.addEventListener("change", measure);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      mq.removeEventListener("change", measure);
      window.removeEventListener("resize", measure);
    };
  }, []);
  return { panelRef, barRef, insets };
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

/**
 * 一覧の欄を先頭へ戻す。欄の中だけが動く画面（PC・iPad・縦長のスマホ）では欄の中を、
 * 画面ごと動く画面（横向きのスマホなど）では画面を動かして、貼り付いた地図の下に見せる
 */
function scrollListTop(sec: HTMLElement | null | undefined) {
  if (!sec) return;
  const own = getComputedStyle(sec).overflowY;
  if (own === "auto" || own === "scroll") sec.scrollTo({ top: 0, behavior: "smooth" });
  else sec.scrollIntoView({ block: "start", behavior: "smooth" });
}

type MapSize = "s" | "m" | "l";
const MAP_SIZE_KEY = "care-office-map:mapsize";
const MAP_SIZES: { v: MapSize; label: string }[] = [
  { v: "s", label: "小" },
  { v: "m", label: "中" },
  { v: "l", label: "大" },
];

/** 記録の画面・月ごとの記録の画面を開いたときに積む履歴の印 */
type PageState = { careRecord?: boolean; careLog?: boolean } | null;

export function OfficeMapApp() {
  const [data, setData] = useState<OfficeData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // 開いたときは営業マップ（2026-12-05、ユーザーの指示）
  const [mode, setMode] = useState<Mode>("sales");
  const [extraOpen, setExtraOpen] = useState(false);
  /** 「さがす」以外のタブで、スマホでは検索窓を畳んでおき、虫めがねを押したときだけ出す */
  const [searchOpen, setSearchOpen] = useState(false);
  /** 地図の高さ（スマホ・iPad の縦向きで、上を固定しているとき）。端末に覚える */
  const [mapSize, setMapSize] = useState<MapSize>("m");
  useEffect(() => {
    const v = localStorage.getItem(MAP_SIZE_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 端末に覚えた値は読み込んだあとにしか分からない
    if (v === "s" || v === "m" || v === "l") setMapSize(v);
  }, []);
  const changeMapSize = (v: MapSize) => {
    setMapSize(v);
    localStorage.setItem(MAP_SIZE_KEY, v);
  };
  /** 画面の下に出す短い知らせ */
  const [toast, setToast] = useState<{ msg: string; key: number } | null>(null);
  const notify = useCallback((msg: string) => setToast({ msg, key: Date.now() }), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);
  /** 一覧を下まで見たときに出す「先頭へ」 */
  const [farDown, setFarDown] = useState(false);
  const onListScroll = (e: React.UIEvent<HTMLElement>) => {
    const far = e.currentTarget.scrollTop > 900;
    if (far !== farDown) setFarDown(far);
  };
  const toTop = () => {
    rootRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    rootRef.current?.querySelector(".pin-list")?.scrollTo({ top: 0, behavior: "smooth" });
  };
  const { panelRef, barRef, insets } = useMapInsets();
  const rootRef = useRef<HTMLDivElement | null>(null);

  // 事業所をさがす
  const [query, setQuery] = useState("");
  /** 検索窓を出しているか（「さがす」で言葉が入っているときは畳まない） */
  const searchShown = searchOpen || (mode === "list" && !!query);
  const toggleSearch = () => {
    if (searchShown) {
      setSearchOpen(false);
      if (mode === "list") setQuery("");
      return;
    }
    // iPhone はタップの中で focus しないとキーボードが出ないので、先に描いてからすぐ focus する
    flushSync(() => setSearchOpen(true));
    rootRef.current?.querySelector<HTMLInputElement>("[data-search] input[type=search]")?.focus();
  };
  const [cats, setCats] = useState<Record<CategoryId, boolean>>(ALL_ON);
  const [radius, setRadius] = useState<number>(DEFAULT_RADIUS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingSelect, setPendingSelect] = useState<string | null>(null);
  const [sameSpot, setSameSpot] = useState(0);
  const [shown, setShown] = useState(PAGE);
  const [fitToken, setFitToken] = useState(0);
  const [focus, setFocus] = useState<{ lat: number; lng: number; token: number } | null>(null);

  // 需要と競合
  const [areas, setAreas] = useState<AreaData | null>(null);
  const [areasError, setAreasError] = useState<string | null>(null);
  const [gapCat, setGapCat] = useState<CategoryId>("hh");
  const [base, setBase] = useState<DemandBase>("p75");
  const [colorMode, setColorMode] = useState<ColorMode>("short");
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [focusCell, setFocusCell] = useState<{ code: string; token: number } | null>(null);

  // 競合の動き
  const [history, setHistory] = useState<HistoryData | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [months, setMonths] = useState(12);
  const [selectedChange, setSelectedChange] = useState<string | null>(null);

  // 法人の勢力
  const [selectedCorp, setSelectedCorp] = useState<string | null>(null);
  const [bothOnly, setBothOnly] = useState(false);
  const [fitPoints, setFitPoints] = useState<{ points: { lat: number; lng: number }[]; token: number } | null>(null);

  // 体制比較（公表ページの詳細）
  const [details, setDetails] = useState<DetailsData | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [compCat, setCompCat] = useState<CompareCat>("hh");
  const [metric, setMetric] = useState<MetricId>("users");
  const [includeStale, setIncludeStale] = useState(false);
  const [selectedComp, setSelectedComp] = useState<string | null>(null);
  const [now] = useState(() => new Date());

  // 営業先のおすすめ（需要と競合の中）
  const [salesSort, setSalesSort] = useState<SalesSort>("short");
  const [salesSel, setSalesSel] = useState<string[]>([]);
  const [salesHi, setSalesHi] = useState<string | null>(null);

  // 営業（記録は全員で共有）
  const salesStore = useSalesStore();
  const [salesView, setSalesView] = useState<SalesView>("never");
  const [salesTarget, setSalesTarget] = useState<SalesTargetCat>("both");
  /** 開いている記録の画面（null なら閉じている） */
  const [recordReq, setRecordReq] = useState<RecordRequest | null>(null);
  /** 月ごとの記録の画面を開いているか */
  const [logOpen, setLogOpen] = useState(false);
  /** アプリを共有（QRコード）の画面 */
  const [shareOpen, setShareOpen] = useState(false);
  const [boardHi, setBoardHi] = useState<string | null>(null);
  /** 地図の点を押して選んだ事業所（「営業」の上に記録の欄を出す） */
  const [boardPick, setBoardPick] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getJson<OfficeData>("/data/offices.json")
      .then((d) => {
        if (!alive) return;
        // 前回選んだ距離（端末ごと）。データと同時に反映して、地図の合わせ直しを1回で済ませる
        try {
          const saved = Number(localStorage.getItem(RADIUS_KEY));
          if ((RADII as readonly number[]).includes(saved)) setRadius(saved);
        } catch {
          // 保存できない端末では毎回の初期値で開く
        }
        setData(d);
        // 近くの新規開設のお知らせに使うので、過去のデータも続けて読んでおく
        getJson<HistoryData>("/data/history.json")
          .then((h) => alive && setHistory(h))
          .catch((e) => alive && setHistoryError(String(e)));
        // 詳細欄・体制比較・営業先で使う公表ページの数字（まだ取得していなければ無い）
        getJson<DetailsData>("/data/details.json")
          .then((x) => alive && setDetails(x))
          .catch((e) => alive && setDetailsError(String(e)));
      })
      .catch((e) => alive && setLoadError(String(e)));
    return () => {
      alive = false;
    };
  }, []);

  // 見方を切り替えたら、範囲の円全体が入るように地図を合わせ直す
  const changeMode = (m: Mode) => {
    setMode(m);
    rootRef.current?.scrollTo({ top: 0 });
    rootRef.current?.querySelector(".pin-list")?.scrollTo({ top: 0 });
    setSearchOpen(false);
    setFitToken((t) => t + 1);
  };

  // 人口は「需要と競合」を初めて開いたときに読む
  useEffect(() => {
    if (mode !== "gap" || areas || areasError) return;
    let alive = true;
    getJson<AreaData>("/data/areas.json")
      .then((a) => alive && setAreas(a))
      .catch((e) => alive && setAreasError(String(e)));
    return () => {
      alive = false;
    };
  }, [mode, areas, areasError]);

  const center = data?.center ?? null;

  // ---------- 事業所をさがす ----------
  const rows: Row[] = useMemo(() => {
    if (!data) return [];
    return data.offices.map((o) => ({
      ...o,
      distance: o.lat != null && o.lng != null ? distanceKm(data.center, { lat: o.lat, lng: o.lng }) : null,
      // 検索は事業所名（と読み）だけで当てる（法人名・住所・電話では当てない。2026-12-08、ユーザーの指示）
      key: searchKey([o.name, o.kana].filter(Boolean).join(" ")),
    }));
  }, [data]);

  // ---------- 営業 ----------
  const today = todayIso(now);
  const salesByOffice = useMemo(
    () => summarize(salesStore.records ?? [], data?.offices ?? []).byOffice,
    [salesStore.records, data],
  );
  // 記録の画面・月ごとの記録の画面は履歴を1つ積んで開く（端末の「戻る」で閉じられるように）。
  // 月ごとの記録の上で記録の画面を開いたときは、戻ると月ごとの記録に戻る
  const openRecord = useCallback((req: RecordRequest) => {
    setRecordReq(req);
    const st = window.history.state as PageState;
    window.history.pushState({ careRecord: true, careLog: !!st?.careLog }, "");
  }, []);
  const closeRecord = useCallback(() => {
    if ((window.history.state as PageState)?.careRecord) window.history.back();
    else setRecordReq(null);
  }, []);
  const openLog = useCallback(() => {
    setLogOpen(true);
    window.history.pushState({ careLog: true }, "");
  }, []);
  const closeLog = useCallback(() => {
    const st = window.history.state as PageState;
    if (st?.careLog && !st.careRecord) window.history.back();
    else setLogOpen(false);
  }, []);
  useEffect(() => {
    const onPop = () => {
      const st = window.history.state as PageState;
      if (!st?.careRecord) setRecordReq(null);
      setLogOpen(!!st?.careLog);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const salesApi: SalesApi = useMemo(
    () => ({ ...salesStore, byOffice: salesByOffice, today, openRecord, notify }),
    [salesStore, salesByOffice, today, openRecord, notify],
  );
  const boardOffices = useMemo(
    () => (mode === "sales" ? salesOffices(rows, (id) => salesByOffice.has(id), salesTarget, radius) : []),
    [mode, rows, salesByOffice, salesTarget, radius],
  );

  const { visible, counts } = useMemo(() => {
    const q = searchKey(query.trim()).replace(/\s/g, "");
    const counts: Record<CategoryId, number> = categoryRecord(0);
    const visible: Row[] = [];
    for (const o of rows) {
      const inRange = o.distance != null ? o.distance <= radius + 1e-9 : true;
      if (!inRange) continue;
      // 言葉で探すときは、ケアマネ（居宅介護支援）・相談支援の事業所だけ（2026-12-08、ユーザーの指示）
      if (q && !(isSearchTarget(o) && o.key.replace(/\s/g, "").includes(q))) continue;
      let on = false;
      for (const c of o.categories) {
        counts[c]++;
        if (cats[c]) on = true;
      }
      if (on) visible.push(o);
    }
    visible.sort((a, b) => {
      if (!!a.self !== !!b.self) return a.self ? -1 : 1;
      if (a.distance == null) return 1;
      if (b.distance == null) return -1;
      return a.distance - b.distance;
    });
    return { visible, counts };
  }, [rows, query, cats, radius]);

  const select = useCallback(
    (id: string, spot = 0, fromMap = false) => {
      setSelectedId((cur) => (cur === id && !fromMap ? null : id));
      setSameSpot(spot);
      const o = rows.find((x) => x.id === id);
      if (!o) return;
      const idx = visible.findIndex((x) => x.id === id);
      if (idx >= shown) setShown(Math.ceil((idx + 1) / PAGE) * PAGE);
      if (fromMap) {
        requestAnimationFrame(() =>
          document.getElementById(`row-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
        );
      } else if (o.lat != null && o.lng != null) {
        setFocus({ lat: o.lat, lng: o.lng, token: Date.now() });
      }
    },
    [rows, visible, shown],
  );

  // 「競合の動き」から事業所の詳細へ移ったとき、一覧に出てから選ぶ
  useEffect(() => {
    if (mode !== "list" || !pendingSelect) return;
    if (!visible.some((o) => o.id === pendingSelect)) return;
    const id = pendingSelect;
    const t = setTimeout(() => {
      setPendingSelect(null);
      select(id);
      requestAnimationFrame(() => document.getElementById(`row-${id}`)?.scrollIntoView({ block: "start" }));
    }, 0);
    return () => clearTimeout(t);
  }, [mode, pendingSelect, visible, select]);

  const changeRadius = (r: number) => {
    setRadius(r);
    setShown(PAGE);
    setFitToken((t) => t + 1);
    try {
      localStorage.setItem(RADIUS_KEY, String(r));
    } catch {
      // 保存できなくても動作には影響しない
    }
  };

  // ---------- 需要と競合 ----------
  const gap = useMemo(() => {
    if (mode !== "gap" || !areas || !data) return null;
    return computeGap(areas.cells, data.offices, { center: data.center, category: gapCat, base, radiusKm: GAP_RADIUS_KM, maxKm: MAX_KM });
  }, [mode, areas, data, gapCat, base]);

  const ranking = useMemo(() => (gap ? shortageRanking(gap.cells.filter((g) => g.distance <= radius), base, 10) : []), [gap, radius, base]);
  const selfCell = useMemo(() => {
    if (!gap || !center) return null;
    const code = meshCodeAt(center.lat, center.lng);
    return gap.cells.find((g) => g.c === code) ?? null;
  }, [gap, center]);
  const selectedCellObj = useMemo(() => gap?.cells.find((g) => g.c === selectedCell) ?? null, [gap, selectedCell]);
  const breaks = useMemo(() => (gap ? countBreaks(gap.cells.map((g) => g[base])) : [1, 2, 3, 4]), [gap, base]);

  const cellOverlay: CellOverlay[] | undefined = useMemo(() => {
    if (mode !== "gap" || !gap) return undefined;
    const out: CellOverlay[] = [];
    for (const g of gap.cells) {
      if (colorMode === "short") {
        const s = shortageStep(g.index);
        if (!s || s.label === "ふつう") continue;
        out.push({ code: g.c, color: s.color, opacity: s.opacity });
      } else {
        const v = g[base];
        if (v <= 0) continue;
        const i = breaks.findIndex((b) => v <= b);
        out.push({ code: g.c, color: COUNT_COLORS[i < 0 ? COUNT_COLORS.length - 1 : i], opacity: 0.6 });
      }
    }
    return out;
  }, [mode, gap, colorMode, base, breaks]);

  const salesCat = SALES_TARGET[gapCat] ?? null;
  const salesItems: SalesItem[] = useMemo(() => {
    if (!gap || !salesCat) return [];
    const byCode = new Map(gap.cells.map((g) => [g.c, g]));
    const out: SalesItem[] = [];
    for (const o of rows) {
      if (o.self || o.lat == null || o.lng == null || o.distance == null || o.distance > radius + 1e-9) continue;
      if (!o.categories.includes(salesCat)) continue;
      const cell = byCode.get(meshCodeAt(o.lat, o.lng));
      if (!cell || cell.index == null || cell.index >= 1) continue;
      out.push({ office: o, cell });
    }
    return sortSales(out, salesSort);
  }, [gap, salesCat, rows, radius, salesSort]);

  const pickCell = useCallback(
    (code: string, fly: boolean) => {
      if (!gap?.cells.some((g) => g.c === code)) {
        setSelectedCell(null);
        return;
      }
      setSelectedCell(code);
      if (fly) setFocusCell({ code, token: Date.now() });
    },
    [gap],
  );

  // ---------- 競合の動き ----------
  const changes = useMemo(() => {
    if (!history || !center) return [];
    return periodChanges(history, center, radius, months).filter((c) => c.categories.some((k) => cats[k]));
  }, [history, center, radius, months, cats]);

  /** 自社と同じサービスで、直近の時点に近くで新しく載った事業所（お知らせ） */
  const alerts = useMemo(() => {
    if (!history || !center) return [];
    return periodChanges(history, center, ALERT_RADIUS_KM, 6).filter(
      (c) => c.kind === "open" && c.categories.some((k) => (ALERT_CATEGORIES as readonly string[]).includes(k)),
    );
  }, [history, center]);

  const officeOfChange = useCallback(
    (c: Change) => data?.offices.find((o) => o.numbers.some((n) => digitsOnly(n) === c.no)) ?? null,
    [data],
  );

  /** 「事業所をさがす」に移って、その事業所の詳細を開く（一覧に出るよう距離と種類を広げる） */
  const openOffice = (id: string) => {
    const o = data?.offices.find((x) => x.id === id);
    if (!o) return;
    const d = o.lat != null && o.lng != null && center ? distanceKm(center, { lat: o.lat, lng: o.lng }) : 0;
    const r = RADII.find((x) => x >= d) ?? RADII[RADII.length - 1];
    if (r > radius) changeRadius(r);
    setQuery("");
    setCats((s) => {
      const next = { ...s };
      for (const k of o.categories) next[k] = true;
      return next;
    });
    changeMode("list");
    setPendingSelect(o.id);
  };

  const openOfficeFromChange = (c: Change) => {
    const o = officeOfChange(c);
    if (o) openOffice(o.id);
  };

  // ---------- 法人の勢力 ----------
  const land = useMemo(
    () => (mode === "corp" && data ? corpLandscape(rows, { radiusKm: radius, cats, bothOnly }) : null),
    [mode, data, rows, radius, cats, bothOnly],
  );
  const selectedCorpObj = useMemo(() => land?.corps.find((c) => c.key === selectedCorp) ?? null, [land, selectedCorp]);

  /** 法人を選ぶ：中身の欄を上に戻して法人の詳細を見せ、（一覧から選んだときは）その法人の事業所が全部入るように地図を合わせる */
  const chooseCorp = useCallback((key: string | null, fit: boolean) => {
    setSelectedCorp(key);
    const sec = document.querySelector<HTMLElement>('section[aria-label="法人の勢力"]');
    // PCでは欄の中を先頭へ、スマホでは画面ごと動かして（貼り付いた地図の下に）見せる
    scrollListTop(sec);
    if (!key) {
      setFitToken((t) => t + 1);
      return;
    }
    const corp = land?.corps.find((c) => c.key === key);
    if (fit && corp) {
      const pts = corp.all.filter((o) => o.lat != null && o.lng != null).map((o) => ({ lat: o.lat as number, lng: o.lng as number }));
      setFitPoints({ points: pts, token: Date.now() });
    }
  }, [land]);

  // ---------- 体制比較 ----------
  const compInfo = COMPARE_CATS.find((c) => c.id === compCat) ?? COMPARE_CATS[0];
  const compItems: CompareItem[] = useMemo(() => {
    if (mode !== "compete") return [];
    const list = rows
      .filter((o) => o.distance != null && o.distance <= radius + 1e-9 && o.kaigoPages?.some((p) => p.code === compInfo.code))
      .map((o) => {
        const hit = detailOf(o, compInfo.code, details?.details);
        return { office: o, d: hit?.d ?? null, stale: hit ? isStale(hit.d, now) : false };
      });
    const val = (x: CompareItem) => (x.d && (includeStale || !x.stale) ? metricOf(x.d, metric) : undefined);
    return list.sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va != null && vb != null && va !== vb) return vb - va;
      if (va == null && vb != null) return 1;
      if (vb == null && va != null) return -1;
      return (a.office.distance ?? 99) - (b.office.distance ?? 99);
    });
  }, [mode, rows, radius, compInfo, details, now, metric, includeStale]);

  /** 「さがす」の詳細に出す順位：範囲内の同じサービス（記入が2年以内のもの）の中で */
  const rankFor: RankFor = useCallback(
    (id, code) => {
      if (!details) return null;
      const me = rows.find((o) => o.id === id);
      const mine = me ? detailOf(me, code, details.details) : null;
      if (!mine) return null;
      const peers = rows
        .filter((o) => o.id !== id && o.distance != null && o.distance <= radius + 1e-9)
        .map((o) => detailOf(o, code, details.details))
        .filter((h): h is NonNullable<typeof h> => !!h && !isStale(h.d, now));
      const items: { label: string; rank: number; of: number }[] = [];
      for (const [label, m] of [
        ["利用者数", "users"],
        ["職員数", "staff"],
      ] as const) {
        const v = metricOf(mine.d, m);
        if (v == null) continue;
        const values = peers.map((h) => metricOf(h.d, m)).filter((x): x is number => x != null);
        if (values.length < 2) continue;
        items.push({ label, rank: rankOf(values, v), of: values.length + 1 });
      }
      const name = COMPARE_CATS.find((c) => c.code === code)?.name ?? "";
      return items.length ? { scope: `自社から${radius}km以内の${name}の中で`, items } : null;
    },
    [details, rows, radius, now],
  );

  const showAlerts = () => {
    setCats(() => {
      const next = categoryRecord(false);
      for (const k of ALERT_CATEGORIES) next[k] = true;
      return next;
    });
    setMonths(6);
    changeRadius(ALERT_RADIUS_KM);
    setSelectedChange(null);
    changeMode("trend");
  };

  // ---------- 地図に描くもの ----------
  const points: MapPoint[] = useMemo(() => {
    if (!data) return [];
    if (mode === "gap") {
      // 選んだサービスの事業所（競合）は濃い灰色、営業先はその種類の色（道順に入れた所は濃い縁）
      const sales = new Set(salesItems.map((x) => x.office.id));
      const pts: MapPoint[] = data.offices
        .filter((o) => o.lat != null && o.lng != null && !o.self && o.categories.includes(gapCat) && !sales.has(o.id))
        .map((o) => ({ id: o.id, lat: o.lat as number, lng: o.lng as number, color: "#334155" }));
      for (const x of salesItems) {
        pts.push({
          id: x.office.id,
          lat: x.office.lat as number,
          lng: x.office.lng as number,
          color: categoryColor(salesCat ?? "cm"),
          style: salesSel.includes(x.office.id) ? "new" : "normal",
        });
      }
      return pts;
    }
    if (mode === "sales") {
      // 連絡の状態で色分け。印を付けた所は濃い縁
      return boardOffices
        .filter((o) => o.lat != null && o.lng != null)
        .map((o) => ({
          id: o.id,
          lat: o.lat as number,
          lng: o.lng as number,
          color: STATUS_INFO[statusOf(salesByOffice.get(o.id))].color,
          style: "normal" as const,
        }));
    }
    if (mode === "compete") {
      // 利用者の多い事業所ほど大きな点。数字の無い・古いものは薄い灰色
      const color = categoryColor(compCat);
      return compItems
        .filter((x) => x.office.lat != null && x.office.lng != null)
        .map((x) => {
          const u = x.d && (includeStale || !x.stale) ? usersOf(x.d) : undefined;
          return {
            id: x.office.id,
            lat: x.office.lat as number,
            lng: x.office.lng as number,
            color,
            style: u == null ? ("muted" as const) : ("normal" as const),
            scale: u == null ? 1 : Math.min(2, 0.7 + Math.sqrt(u) / 10),
          };
        });
    }
    if (mode === "corp") {
      // 選んだ法人の事業所（10km圏すべて）を種類の色で、ほかは範囲内のものを薄い灰色で
      const pts: MapPoint[] = [];
      const mine = new Set(selectedCorpObj?.all.map((o) => o.id) ?? []);
      for (const o of rows) {
        if (o.lat == null || o.lng == null || o.self) continue;
        if (mine.has(o.id)) {
          pts.push({ id: o.id, lat: o.lat, lng: o.lng, color: categoryColor(o.categories.find((c) => cats[c]) ?? o.categories[0]) });
        } else if (o.distance != null && o.distance <= radius && o.categories.some((c) => cats[c])) {
          pts.push({ id: o.id, lat: o.lat, lng: o.lng, color: "#a3aca6", style: "muted" });
        }
      }
      return pts;
    }
    if (mode === "trend") {
      return changes
        .filter((c) => c.lat != null && c.lng != null)
        .map((c) => ({
          id: c.key,
          lat: c.lat as number,
          lng: c.lng as number,
          color: categoryColor(c.categories.find((k) => cats[k]) ?? c.categories[0]),
          style: c.kind === "closed" || c.kind === "dropped" ? ("gone" as const) : ("new" as const),
        }));
    }
    return visible
      .filter((o) => o.lat != null && o.lng != null && !o.self)
      .map((o) => ({
        id: o.id,
        lat: o.lat as number,
        lng: o.lng as number,
        // 絞り込みで表示中の種類のうち、いちばん先のものの色で塗る
        color: categoryColor(o.categories.find((c) => cats[c]) ?? o.categories[0]),
      }));
  }, [data, mode, gapCat, changes, visible, cats, rows, radius, selectedCorpObj, salesItems, salesCat, salesSel, compItems, compCat, includeStale, boardOffices, salesByOffice]);

  const onMapSelect = useCallback(
    (id: string, spot: number) => {
      if (mode === "list") select(id, spot, true);
      else if (mode === "sales") {
        // 点を押したら、その事業所の記録の欄を上に出す
        setBoardHi(id);
        setBoardPick(id);
        const sec = document.querySelector<HTMLElement>('section[aria-label="営業"]')?.parentElement;
        scrollListTop(sec);
      } else if (mode === "corp") {
        // 点を押したら、その事業所の法人を選ぶ
        const o = data?.offices.find((x) => x.id === id);
        const k = o ? corpKeyOf(o) : null;
        if (k) chooseCorp(k, false);
      } else if (mode === "compete") {
        setSelectedComp(id);
        requestAnimationFrame(() =>
          document.getElementById(`cmp-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
        );
      } else if (mode === "trend") {
        setSelectedChange(id);
        requestAnimationFrame(() =>
          document.getElementById(`chg-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
        );
      } else {
        const o = data?.offices.find((x) => x.id === id);
        if (o?.lat != null && o.lng != null) pickCell(meshCodeAt(o.lat, o.lng), false);
        // 営業先の点なら、一覧のその行を見せる
        if (salesItems.some((x) => x.office.id === id)) {
          setSalesHi(id);
          requestAnimationFrame(() =>
            document.getElementById(`sales-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
          );
        }
      }
    },
    [mode, select, data, pickCell, chooseCorp, salesItems],
  );

  const onCellSelect = useCallback((code: string) => pickCell(code, false), [pickCell]);

  const hasData = (data?.offices.length ?? 0) > 0;
  const gapCatName = CATEGORIES.find((c) => c.id === gapCat)?.name ?? "";

  const radiusChips = (
    <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:overflow-visible lg:pb-0" role="group" aria-label="自社からの距離">
      <span className="shrink-0 pr-0.5 text-xs text-muted">距離</span>
      {RADII.map((r) => (
        <button key={r} type="button" aria-pressed={radius === r} onClick={() => changeRadius(r)} className={`chip ${radius === r ? "chip-on" : ""}`}>
          {r}km
        </button>
      ))}
    </div>
  );

  const categoryChips = (withCounts: boolean) => (
    <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5 lg:flex-wrap lg:overflow-visible lg:pb-0" role="group" aria-label="サービスの種類">
      {CATEGORIES.filter((c) => c.id !== "ot" || counts.ot > 0).map((c) => {
        const on = cats[c.id];
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            onClick={() => {
              setCats((s) => ({ ...s, [c.id]: !s[c.id] }));
              setShown(PAGE);
            }}
            className={`chip ${on ? "" : "opacity-50 shadow-none"}`}
            style={on ? { borderColor: `${c.color}80`, background: `linear-gradient(135deg, ${c.color}40, ${c.color}12)`, boxShadow: `0 0 16px -6px ${c.color}` } : undefined}
          >
            <span
              className="h-2.5 w-2.5 rounded-full transition-shadow"
              style={on ? { background: c.color, boxShadow: `0 0 0 3px ${c.color}40, 0 0 12px ${c.color}` } : { boxShadow: `inset 0 0 0 2px ${c.color}` }}
            />
            {c.name}
            {withCounts && <span className="text-[11px] font-bold tabular-nums" style={{ color: on ? lighten(c.color) : undefined }}>{counts[c.id]}</span>}
          </button>
        );
      })}
    </div>
  );

  const searchIcon = (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
  const modeIndex = MAIN_MODES.findIndex((m) => m.id === mode);
  const extraMode = modeIndex < 0;

  return (
    <SalesContext.Provider value={salesApi}>
    <div ref={rootRef} onScroll={onListScroll} className="pin-root relative h-full overflow-y-auto overscroll-contain lg:overflow-visible">
      {/* スマホで地図の外に見える背景（PCでは地図が全面に敷かれるので出さない） */}
      <div className="aurora lg:hidden" aria-hidden="true" />
      <div className="pin-col mx-auto flex min-h-full max-w-[1400px] flex-col gap-2.5 px-4 pt-2.5 lg:h-full lg:max-w-none lg:p-0">
        {/* スマホでは箱を作らず中身を縦に並べる（地図を間に挟むため）。PCでは左に浮かぶパネル */}
        <div
          ref={panelRef}
          className="contents lg:glass lg:absolute lg:bottom-4 lg:left-4 lg:top-4 lg:z-20 lg:flex lg:w-[440px] lg:flex-col lg:gap-3 lg:rounded-[1.75rem] lg:px-4 lg:pt-4"
        >
          <span className="scanline hidden lg:block" aria-hidden="true" />
          <header className="order-1 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="brand-mark grid h-9 w-9 shrink-0 place-items-center rounded-[0.85rem] lg:h-10 lg:w-10 lg:rounded-[0.9rem]" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" />
                  <circle cx="12" cy="10" r="2.4" fill="currentColor" stroke="none" />
                </svg>
              </span>
              <h1 className="min-w-0 truncate text-[19px] font-bold leading-tight tracking-wide">
                つむぐ<span className="text-grad">営業マップ</span>
              </h1>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
            {mode === "list" && (
              <a href="#about-data" className="chip hidden shrink-0 py-1.5 text-xs font-bold text-ink lg:inline-flex">
                データについて
              </a>
            )}
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              aria-label="アプリを共有（QRコード）"
              title="アプリを共有（QRコード）"
              className="chip shrink-0 px-2.5 py-2 text-ink"
            >
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
                <path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3" />
              </svg>
            </button>
            {/* スマホ・iPad（縦）は検索窓を畳んでおき、押したときだけ出す（一覧の場所を広く取るため。2026-12-05、ユーザーの指示） */}
            <button
              type="button"
              aria-expanded={searchShown}
              onClick={toggleSearch}
              className={`chip shrink-0 gap-1.5 px-3.5 py-2 text-[13px] font-bold lg:hidden ${searchShown ? "chip-on" : "text-ink"}`}
            >
              {searchShown ? (
                <>
                  <span aria-hidden="true" className="text-base leading-none">×</span>
                  閉じる
                </>
              ) : (
                <>
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                  検索
                </>
              )}
            </button>
            </div>
          </header>

          <div className="order-2 grid gap-1.5">
            <nav
              className="glass relative grid grid-cols-2 rounded-[0.9rem] p-[3px] text-[15px] font-bold leading-tight shadow-[var(--shadow-card)]"
              aria-label="見方"
            >
              <span
                className={`tab-pill ${extraMode ? "opacity-0" : ""}`}
                aria-hidden="true"
                style={{ "--tab": Math.max(0, modeIndex), "--tabs": MAIN_MODES.length } as React.CSSProperties}
              />
              {MAIN_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={mode === m.id}
                  onClick={() => changeMode(m.id)}
                  className={`relative z-10 rounded-[0.65rem] px-2 py-2.5 transition-colors duration-300 ${mode === m.id ? "text-on-grad" : "text-ink/70 hover:text-accent"}`}
                >
                  {m.label}
                </button>
              ))}
            </nav>
            {/* ほとんど使わない分析は小さく畳んでおく */}
            <div className="flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-muted">
              <button
                type="button"
                aria-expanded={extraOpen || extraMode}
                onClick={() => setExtraOpen((v) => !v)}
                className="underline-offset-2 hover:text-accent hover:underline"
              >
                その他の分析 {extraOpen || extraMode ? "▴" : "▾"}
              </button>
              {(extraOpen || extraMode) &&
                EXTRA_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={mode === m.id}
                    onClick={() => changeMode(m.id)}
                    className={`chip px-2 py-0.5 text-[11px] ${mode === m.id ? "chip-on" : ""}`}
                  >
                    {m.label.replace("|", "")}
                  </button>
                ))}
              {mode === "list" && (
                <a href="#about-data" className="ml-auto underline-offset-2 hover:text-accent hover:underline lg:hidden">
                  データについて
                </a>
              )}
            </div>
          </div>

          {mode === "list" ? (
            <label data-search="" className={`field order-3 items-center gap-2 px-3 ${searchShown ? "flex" : "hidden"} lg:flex`}>
              {searchIcon}
              <input
                type="search"
                autoComplete="off"
                enterKeyHint="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShown(PAGE);
                }}
                placeholder="ケアマネ・相談支援の事業所名で探す"
                aria-label="事業所を検索"
                className="has-custom-clear min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none placeholder:text-muted/70"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink/8 text-sm text-muted hover:bg-ink/15"
                  aria-label="検索語を消す"
                >
                  ×
                </button>
              )}
            </label>
          ) : (
            <div data-search="" className={`order-3 ${searchOpen ? "" : "hidden"} lg:block`}>
              <SearchJump rows={rows} onPick={openOffice} />
            </div>
          )}


          <section
            onScroll={onListScroll}
            className="pin-list thin-scroll order-7 scroll-mt-[calc(max(14rem,36dvh)+0.5rem)] pb-6 lg:min-h-0 lg:flex-1 lg:scroll-mt-0 lg:overflow-y-auto lg:pb-4 lg:-mx-4 lg:px-4"
            aria-label={modeName(mode)}
          >
            {/* お知らせは一覧の先頭に置く（スマホ・iPad では上が動かないので、上に置くと一覧が狭くなる） */}
            {mode === "list" && alerts.length > 0 && (
              <button
                type="button"
                onClick={showAlerts}
                className="card card-hover card-hero mb-2 flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-[13px]"
              >
                <span className="flex min-w-0 items-start gap-2">
                  <span className="relative mt-1.5 flex h-2 w-2 shrink-0" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#d4531a] opacity-60 motion-reduce:animate-none" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-[#d4531a]" />
                  </span>
                  <span className="min-w-0">
                    <b>{ALERT_RADIUS_KM}km以内に新しい訪問介護・障害の訪問系が{alerts.length}件</b>
                    <span className="text-muted">（{ymLabel(alerts[0].to)}までの半年の公表）</span>
                  </span>
                </span>
                <span className="bg-grad shrink-0 rounded-full px-2.5 py-1 text-xs font-bold">見る</span>
              </button>
            )}
            {mode === "gap" && (
              <GapPanel
                gap={gap}
                error={areasError}
                category={gapCat}
                base={base}
                colorMode={colorMode}
                radiusKm={radius}
                ranking={ranking}
                selfCell={selfCell}
                selectedCell={selectedCellObj}
                breaks={breaks}
                onPickCell={(code) => pickCell(code, true)}
                extra={
                  salesCat && center ? (
                    <SalesPanel
                      items={salesItems}
                      cat={gapCat}
                      catName={gapCatName}
                      targetName={CATEGORIES.find((c) => c.id === salesCat)?.name ?? ""}
                      radiusKm={radius}
                      sort={salesSort}
                      onSort={setSalesSort}
                      selected={salesSel}
                      onToggle={(id) => setSalesSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
                      onClear={() => setSalesSel([])}
                      highlightId={salesHi}
                      center={center}
                      onFocus={(id) => {
                        setSalesHi(id);
                        const o = data?.offices.find((x) => x.id === id);
                        if (o?.lat != null && o.lng != null) {
                          setFocus({ lat: o.lat, lng: o.lng, token: Date.now() });
                          pickCell(meshCodeAt(o.lat, o.lng), false);
                        }
                      }}
                      onOpenOffice={openOffice}
                    />
                  ) : null
                }
              />
            )}

            {mode === "sales" && center && (
              <>
                {boardPick && rows.find((o) => o.id === boardPick) && (
                  <PickedOffice
                    office={rows.find((o) => o.id === boardPick)!}
                    onClose={() => setBoardPick(null)}
                    onOpenOffice={openOffice}
                  />
                )}
                <SalesBoard
                  rows={rows}
                  target={salesTarget}
                  radiusKm={radius}
                  view={salesView}
                  onView={setSalesView}
                  highlightId={boardHi}
                  onFocus={(id) => {
                    setBoardHi(id);
                    const o = data?.offices.find((x) => x.id === id);
                    if (o?.lat != null && o.lng != null) setFocus({ lat: o.lat, lng: o.lng, token: Date.now() });
                  }}
                  onOpenOffice={openOffice}
                  onOpenLog={openLog}
                  onShare={() => setShareOpen(true)}
                />
              </>
            )}

            {mode === "compete" && (
              <ComparePanel
                details={details}
                error={detailsError}
                cat={compCat}
                radiusKm={radius}
                metric={metric}
                items={compItems}
                includeStale={includeStale}
                onIncludeStale={setIncludeStale}
                selectedId={selectedComp}
                onSelect={(id) => {
                  setSelectedComp((cur) => (cur === id ? null : id));
                  const o = data?.offices.find((x) => x.id === id);
                  if (o?.lat != null && o.lng != null) setFocus({ lat: o.lat, lng: o.lng, token: Date.now() });
                }}
                onOpenOffice={openOffice}
                forms={data?.kaigoDetailForms}
                now={now}
              />
            )}

            {mode === "corp" && (
              <CorpPanel
                land={land}
                radiusKm={radius}
                selected={selectedCorpObj}
                onSelectCorp={(k) => chooseCorp(k, true)}
                onOpenOffice={openOffice}
              />
            )}

            {mode === "trend" && (
              <TrendPanel
                history={history}
                error={historyError}
                center={center}
                radiusKm={radius}
                cats={cats}
                months={months}
                changes={changes}
                selectedKey={selectedChange}
                onSelect={(key) => {
                  setSelectedChange((cur) => (cur === key ? null : key));
                  const c = changes.find((x) => x.key === key);
                  if (c?.lat != null && c.lng != null) setFocus({ lat: c.lat, lng: c.lng, token: Date.now() });
                }}
                hasCurrent={(c) => !!officeOfChange(c)}
                onOpenOffice={openOfficeFromChange}
              />
            )}

            {mode === "list" && (
              <>
                <div className="pin-sticky sticky top-[max(14rem,36dvh)] z-10 -mx-1 mb-1 lg:top-0 flex items-baseline justify-between rounded-b-xl bg-paper px-1.5 pb-1.5 pt-0.5 text-xs text-muted lg:bg-[#0a1218]/85 lg:backdrop-blur-md">
                  <span>
                    <span className="hud-label mr-1.5 text-muted">Results</span>
                    <b className="text-grad text-[22px] font-bold tabular-nums">{visible.length.toLocaleString("ja-JP")}</b> 件
                  </span>
                  <span className="flex items-center gap-1">
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <path d="M4 6h16M7 12h10M10 18h4" />
                    </svg>
                    自社から近い順
                  </span>
                </div>

                {!data && !loadError && (
                  <div className="grid gap-1.5" role="status" aria-label="事業所データを読み込んでいます">
                    {[0, 1, 2, 3, 4].map((i) => (
                      <div key={i} className="shimmer h-[78px] rounded-2xl" />
                    ))}
                  </div>
                )}
                {loadError && <Note title="事業所データを読み込めませんでした">通信状態を確認して、開き直してください。（{loadError}）</Note>}
                {data && !hasData && (
                  <Note title="事業所データはまだ入っていません">
                    GitHub の Actions にある「事業所データの更新」を実行すると、厚生労働省と WAM NET の公表データを取り込んでここに並びます。
                  </Note>
                )}
                {hasData && visible.length === 0 && (
                  <Note title="条件に合う事業所がありません">距離を広げるか、サービスの絞り込みや検索語を見直してください。</Note>
                )}

                <ol className="rise-stagger flex flex-col gap-2">
                  {visible.slice(0, shown).map((o) => (
                    <OfficeRow
                      key={o.id}
                      office={o}
                      open={o.id === selectedId}
                      sameSpot={o.id === selectedId ? sameSpot : 0}
                      center={center}
                      forms={data?.kaigoDetailForms}
                      details={details}
                      rankFor={rankFor}
                      now={now}
                      onToggle={() => select(o.id)}
                    />
                  ))}
                </ol>
                {visible.length > shown && (
                  <button
                    type="button"
                    onClick={() => setShown((s) => s + PAGE)}
                    className="mt-2 w-full rounded-2xl border border-dashed border-accent/30 bg-accent/[0.04] py-2.5 text-sm font-bold text-accent transition-colors hover:bg-accent/10"
                  >
                    さらに表示（残り {(visible.length - shown).toLocaleString("ja-JP")} 件）
                  </button>
                )}

                {data && (
                  <AboutData
                    data={data}
                    extra={
                      <p className="text-[11px] leading-relaxed text-muted">
                        「需要と競合」の人口：総務省統計局「令和2年国勢調査」250mメッシュ・小地域境界（e-Stat）を加工。
                        「競合の動き」：厚生労働省（2021年6月末〜）・WAM NET（2021年11月末〜）の過去の公表データを加工。
                        「体制比較」と詳細の「体制」：介護サービス情報公表システム（厚生労働省）の各事業所の公表ページ（基本情報）を年2回取得して読み取り・加工
                        {details ? `（${details.generatedAt.slice(0, 10).replaceAll("-", "/")} 作成、${Object.keys(details.details).length}ページ分）` : ""}。
                      </p>
                    }
                  />
                )}
              </>
            )}
          </section>
        </div>

        {/* 絞り込み。スマホでは検索窓の下、PCでは地図の上に浮かぶ */}
        <div
          ref={barRef}
          className="order-4 flex flex-col gap-2 lg:glass lg:absolute lg:left-[472px] lg:top-4 lg:max-w-[calc(100%-488px)] lg:z-10 lg:flex-row lg:flex-wrap lg:items-center lg:gap-x-5 lg:gap-y-2 lg:rounded-2xl lg:px-4 lg:py-2.5"
        >
          {mode === "list" && (
            <>
              {categoryChips(true)}
              {radiusChips}
            </>
          )}
          {mode === "gap" && (
            <>
              <PickChips
                label="比べる"
                options={GAP_CATEGORIES.map((c) => ({ value: c.id, label: c.name, color: c.color }))}
                value={gapCat}
                onChange={(v) => {
                  setGapCat(v);
                  setSalesSel([]);
                  setSalesHi(null);
                  // 障害のサービスは高齢者ではなく総人口で見るのが自然なので、切り替えたときに寄せる
                  if ((v === "dv" || v === "cs") && base !== "pop") setBase("pop");
                  if (v !== "dv" && v !== "cs" && base === "pop") setBase("p75");
                }}
              />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 lg:gap-x-5">
                <PickChips
                  label="人数"
                  options={(["p75", "p65", "pop"] as DemandBase[]).map((b) => ({ value: b, label: DEMAND_LABEL[b] }))}
                  value={base}
                  onChange={setBase}
                />
                <PickChips
                  label="色"
                  options={[
                    { value: "short" as ColorMode, label: "足りなさ" },
                    { value: "count" as ColorMode, label: "人数" },
                  ]}
                  value={colorMode}
                  onChange={setColorMode}
                />
              </div>
              {radiusChips}
            </>
          )}
          {mode === "sales" && (
            <>
              <PickChips label="営業先" options={SALES_TARGETS} value={salesTarget} onChange={setSalesTarget} />
              {radiusChips}
            </>
          )}
          {mode === "trend" && (
            <>
              {categoryChips(false)}
              <PickChips label="期間" options={PERIODS} value={months} onChange={setMonths} />
              {radiusChips}
            </>
          )}
          {mode === "compete" && (
            <>
              <PickChips
                label="比べる"
                options={COMPARE_CATS.map((c) => ({ value: c.id, label: c.name, color: categoryColor(c.id) }))}
                value={compCat}
                onChange={(v) => {
                  setCompCat(v);
                  setSelectedComp(null);
                  const code = COMPARE_CATS.find((c) => c.id === v)?.code ?? "110";
                  if (!metricsFor(code).includes(metric)) setMetric("users");
                }}
              />
              <PickChips
                label="並べ替え"
                options={metricsFor(compInfo.code).map((m) => ({ value: m, label: METRIC_LABEL[m].replace("（前年同月比）", "") }))}
                value={metric}
                onChange={setMetric}
              />
              {radiusChips}
            </>
          )}
          {mode === "corp" && (
            <>
              {categoryChips(false)}
              <PickChips
                label="法人"
                options={[
                  { value: "all", label: "すべて" },
                  { value: "both", label: "介護＋障害の両方をしている法人" },
                ]}
                value={bothOnly ? "both" : "all"}
                onChange={(v) => setBothOnly(v === "both")}
              />
              {radiusChips}
            </>
          )}
        </div>

        <div className={`pin-map map-${mapSize} sticky top-0 z-30 order-6 -mx-4 h-[max(14rem,36dvh)] shrink-0 bg-paper px-4 pb-2 pt-1 lg:absolute lg:inset-0 lg:z-0 lg:mx-0 lg:h-auto lg:bg-transparent lg:p-0`}>
          <div className="relative h-full">
          {center ? (
            <OfficeMap
              center={center}
              radiusKm={radius}
              points={points}
              selectedId={
                mode === "trend"
                  ? selectedChange
                  : mode === "list"
                    ? selectedId
                    : mode === "compete"
                      ? selectedComp
                      : mode === "gap"
                        ? salesHi
                        : mode === "sales"
                          ? boardHi
                          : null
              }
              onSelect={onMapSelect}
              cells={cellOverlay}
              focusCell={mode === "gap" ? focusCell : null}
              onCellSelect={mode === "gap" ? onCellSelect : undefined}
              fitToken={fitToken}
              focus={focus}
              fitPoints={fitPoints}
              insets={insets}
              className={MAP_FRAME}
            />
          ) : (
            <div className={`shimmer h-full w-full ${MAP_FRAME}`} />
          )}
          {/* 地図の高さ（スマホ・iPad の縦向きで上を固定しているときだけ出す。端末に覚える） */}
          <div
            className="pin-handle absolute right-3 top-3 z-[1000] items-center rounded-full border border-white/10 bg-[#0b141b]/85 p-0.5 text-[11px] text-muted shadow-[var(--shadow-card)] backdrop-blur-md"
            role="group"
            aria-label="地図の大きさ"
          >
            <span className="px-1.5">地図</span>
            {MAP_SIZES.map((m) => (
              <button
                key={m.v}
                type="button"
                aria-pressed={mapSize === m.v}
                onClick={() => changeMapSize(m.v)}
                className={`min-w-8 rounded-full px-2 py-1 font-bold transition-colors ${mapSize === m.v ? "bg-accent/25 text-accent" : "hover:text-ink"}`}
              >
                {m.label}
              </button>
            ))}
          </div>
          </div>
        </div>
      </div>
    </div>
    {farDown && (
      <button
        type="button"
        onClick={toTop}
        aria-label="一覧の先頭へ"
        className="glass fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 grid h-12 w-12 place-items-center rounded-full text-lg font-bold text-accent shadow-[var(--shadow-card)] lg:left-[400px] lg:right-auto"
      >
        ↑
      </button>
    )}
    {toast && (
      <div
        key={toast.key}
        role="status"
        className="rise pointer-events-none fixed inset-x-0 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-[3200] mx-auto w-max max-w-[90vw] rounded-full border border-accent/40 bg-[#0b141b]/95 px-5 py-2.5 text-[14px] font-bold text-ink shadow-[var(--shadow-card)] backdrop-blur-md"
      >
        <span className="mr-1.5 text-accent">✓</span>
        {toast.msg}
      </div>
    )}
    {shareOpen && <ShareApp onClose={() => setShareOpen(false)} />}
    {logOpen && (
      <LogPage
        rows={rows}
        onClose={closeLog}
        onOpenOffice={(id) => {
          closeLog();
          openOffice(id);
        }}
        onExport={(records, name) => downloadCsv(records, rows, name)}
      />
    )}
    {recordReq && <RecordPage req={recordReq} rows={rows} byOffice={salesByOffice} today={today} onClose={closeRecord} />}
    </SalesContext.Provider>
  );
}

/** 「営業」で地図の点を押したときに上に出す、その事業所の記録の欄 */
function PickedOffice({ office: o, onClose, onOpenOffice }: { office: Row; onClose: () => void; onOpenOffice: (id: string) => void }) {
  return (
    <div className="card card-on mb-2 grid gap-2 p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="break-words text-[15px] font-bold leading-snug">{o.name}</p>
          <p className="break-words text-xs text-muted">
            {o.address}
            {o.tel ? `・TEL ${o.tel}` : ""}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="閉じる" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink/8 text-muted hover:bg-ink/15">
          ×
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <NavLink o={o} />
        {o.tel && (
          <a className={ACT} href={`tel:${digitsOnly(o.tel)}`}>
            電話
          </a>
        )}
      </div>
      <SalesLog key={o.id} officeId={o.id} target={{ name: o.name, nos: officeNos(o) }} />
      <button type="button" onClick={() => onOpenOffice(o.id)} className="text-left text-xs text-accent underline underline-offset-2">
        「さがす」で詳細を開く
      </button>
    </div>
  );
}
