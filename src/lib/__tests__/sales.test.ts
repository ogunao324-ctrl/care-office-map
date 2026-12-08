/**
 * 営業の記録（確かめ・事業所との結び付け・まとめ・CSV）と、ログインの印のテスト
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPassword, createSession, safeNext, verifySession } from "../auth";
import { redisFromEnv } from "../server/store";
import { buildReport, buildVisitReport, reportFileName, visitFileName } from "../report";
import { isSearchTarget } from "../search-target";
import {
  addDays,
  daysBetween,
  fmtDay,
  indexOffices,
  isDate,
  matchOffice,
  sanitizeInput,
  shiftMonth,
  fmtMonth,
  monthSummary,
  splitList,
  joinList,
  HANDED_PRESETS,
  statusOf,
  summarize,
  toCsv,
  todayIso,
  type SalesRecord,
} from "../sales";

const rec = (over: Partial<SalesRecord>): SalesRecord => ({
  id: over.id ?? Math.random().toString(36).slice(2),
  nos: ["1270100001"],
  officeName: "ケアプランA",
  date: "2026-11-20",
  kind: "visit",
  createdAt: "2026-11-20T01:00:00.000Z",
  updatedAt: "2026-11-20T01:00:00.000Z",
  ...over,
});

test("日付の確かめと計算", () => {
  assert.equal(isDate("2026-02-28"), true);
  assert.equal(isDate("2026-02-30"), false);
  assert.equal(isDate("2026-2-3"), false);
  assert.equal(addDays("2026-12-25", 14), "2027-01-08");
  assert.equal(daysBetween("2026-11-20", "2026-12-04"), 14);
  assert.equal(fmtDay("2026-12-04", "2026-12-04"), "12/4（金）");
  assert.equal(fmtDay("2025-12-04", "2026-12-04"), "2025/12/4（木）");
  // 日本時間で日付が変わる（UTC の 15時 = 日本の 0時）
  assert.equal(todayIso(new Date("2026-12-04T14:59:00Z")), "2026-12-04");
  assert.equal(todayIso(new Date("2026-12-04T15:00:00Z")), "2026-12-05");
});

test("受け取った値の確かめ", () => {
  const ok = sanitizeInput({
    nos: ["127-010-0001", "1270100001", "x"],
    officeName: "  ケアプランA ",
    date: "2026-12-04",
    kind: "visit",
    person: "山田\u0007さん",
    note: "",
    next: "",
    by: "小川",
    extra: "捨てる",
  });
  assert.ok(ok.ok);
  assert.deepEqual(ok.value, { nos: ["1270100001"], officeName: "ケアプランA", date: "2026-12-04", kind: "visit", person: "山田さん", by: "小川" });

  const bad = (b: object) => {
    const r = sanitizeInput({ nos: ["1270100001"], officeName: "A", date: "2026-12-04", kind: "tel", ...b });
    return r.ok ? null : r.error;
  };
  assert.equal(bad({}), null);
  assert.match(bad({ nos: [] }) ?? "", /事業所番号/);
  assert.match(bad({ date: "2026/12/04" }) ?? "", /日付/);
  assert.match(bad({ kind: "drop table" }) ?? "", /方法/);
  assert.match(bad({ next: "来週" }) ?? "", /予定日/);
  const long = sanitizeInput({ nos: ["1270100001"], officeName: "A", date: "2026-12-04", kind: "tel", note: "あ".repeat(3000) });
  assert.ok(long.ok && long.value.note?.length === 2000);
  assert.equal(sanitizeInput(null).ok, false);

  // 時刻・不在
  const t = sanitizeInput({ nos: ["1270100001"], officeName: "A", date: "2026-12-04", kind: "visit", time: "09:30", absent: true });
  assert.ok(t.ok && t.value.time === "09:30" && t.value.absent === true);
  const t2 = sanitizeInput({ nos: ["1270100001"], officeName: "A", date: "2026-12-04", kind: "visit", time: "", absent: "yes" });
  assert.ok(t2.ok && t2.value.time === undefined && t2.value.absent === undefined);
  assert.match(bad({ time: "25:00" }) ?? "", /時刻/);
  assert.match(bad({ time: "9:30" }) ?? "", /時刻/);
});

test("担当者・渡した物の並び（「、」で区切って持つ）", () => {
  assert.deepEqual(splitList("山田、 佐藤,鈴木，山田"), ["山田", "佐藤", "鈴木"]);
  assert.deepEqual(splitList(undefined), []);
  assert.equal(joinList(["名刺", " パンフレット ", "", "名刺"]), "名刺、パンフレット");
  assert.deepEqual(HANDED_PRESETS, ["名刺", "パンフレット", "空き状況の案内"]);
});

test("記録の保存先を環境変数から見つける", () => {
  assert.equal(redisFromEnv({}), null);
  assert.deepEqual(redisFromEnv({ KV_URL: "rediss://default:x@h:6379" }), { kind: "tcp", url: "rediss://default:x@h:6379" });
  // Vercel の Storage で前置きを付けて繋いだとき（名前が KV_URL ではない）
  assert.deepEqual(redisFromEnv({ STORAGE_URL: "https://example.com", KV_STORE_REDIS_URL: "redis://h:1" }), { kind: "tcp", url: "redis://h:1" });
  assert.deepEqual(redisFromEnv({ DATABASE_URL: "postgres://x", MY_URL: "redis://h:2" }), { kind: "tcp", url: "redis://h:2" });
  assert.deepEqual(redisFromEnv({ ABC_KV_REST_API_URL: "https://x.upstash.io/", ABC_KV_REST_API_TOKEN: "t", KV_URL: "redis://h:3" }), {
    kind: "rest",
    url: "https://x.upstash.io",
    token: "t",
  });
  // トークンの無い REST・http の REST は使わない
  assert.equal(redisFromEnv({ KV_REST_API_URL: "https://x" }), null);
  assert.equal(redisFromEnv({ KV_REST_API_URL: "http://x", KV_REST_API_TOKEN: "t" }), null);
});

test("記録 → 事業所（同じ番号が別々の事業所に付いているとき）", () => {
  const offices = [
    { id: "o1", name: "虹色介護ステーション", numbers: ["1270302001"] }, // 訪問介護
    { id: "o2", name: "虹色介護ステーション", numbers: ["1270302001"] }, // 居宅介護支援（別の場所に載っている）
    { id: "o3", name: "なのはな幕張", numbers: ["1270200874", "1210100556"] },
    { id: "o4", name: "なのはな幕張", numbers: ["1210100556"] },
    { id: "o5", name: "ケアプランB", numbers: ["1270100002"] },
  ];
  const idx = indexOffices(offices);
  assert.equal(matchOffice({ nos: ["1270100002"], officeName: "ケアプランB" }, idx)?.id, "o5");
  assert.equal(matchOffice({ nos: ["1270200874", "1210100556"], officeName: "なのはな幕張" }, idx)?.id, "o3");
  assert.equal(matchOffice({ nos: ["1210100556"], officeName: "なのはな幕張" }, idx)?.id, "o4");
  // 番号の組が同じなら先のもの（データの順は取り直しても介護→障害の順で変わらない）
  assert.equal(matchOffice({ nos: ["1270302001"], officeName: "虹色介護ステーション" }, idx)?.id, "o1");
  // 名前が変わっても番号で引ける
  assert.equal(matchOffice({ nos: ["1270100002"], officeName: "旧名" }, idx)?.id, "o5");
  assert.equal(matchOffice({ nos: ["9999999999"], officeName: "ケアプランB" }, idx), null);
});

test("事業所ごとのまとめと状態", () => {
  const offices = [
    { id: "a", name: "ケアプランA", numbers: ["1270100001"] },
    { id: "b", name: "ケアプランB", numbers: ["1270100002"] },
  ];
  const records = [
    rec({ id: "1", date: "2026-10-01", kind: "visit", next: "2026-11-01" }),
    rec({ id: "2", date: "2026-11-20", kind: "tel", next: "2026-12-10", createdAt: "2026-11-20T02:00:00.000Z" }),
    rec({ id: "3", date: "2026-11-20", kind: "referral", createdAt: "2026-11-20T01:00:00.000Z" }),
    rec({ id: "4", nos: ["1270100002"], officeName: "ケアプランB", date: "2026-08-01" }),
    rec({ id: "5", nos: ["5555555555"], officeName: "閉じた事業所" }),
  ];
  const { byOffice, orphans } = summarize(records, offices);
  const a = byOffice.get("a")!;
  assert.deepEqual(
    a.records.map((r) => r.id),
    ["2", "3", "1"],
  );
  assert.equal(a.lastContact, "2026-11-20");
  assert.equal(a.lastKind, "tel");
  assert.equal(a.lastVisit, "2026-10-01");
  assert.equal(a.next, "2026-12-10");
  assert.equal(a.referrals, 1);
  assert.deepEqual(
    orphans.map((r) => r.id),
    ["5"],
  );

  assert.equal(statusOf(a), "met");
  assert.equal(statusOf(byOffice.get("b")), "met");
  assert.equal(statusOf(undefined), "never");
  // 不在だけなら黄、あとで会えたら緑
  const absentOnly = summarize([rec({ id: "x1", nos: ["1270100001"], date: "2026-12-01", kind: "visit", absent: true })], offices).byOffice;
  const [ao] = [...absentOnly.values()];
  assert.equal(statusOf(ao), "absent");
  const later = summarize(
    [
      rec({ id: "x1", nos: ["1270100001"], date: "2026-12-01", kind: "visit", absent: true }),
      rec({ id: "x2", nos: ["1270100001"], date: "2026-12-08", kind: "visit" }),
    ],
    offices,
  ).byOffice;
  const [lo] = [...later.values()];
  assert.equal(statusOf(lo), "met");
  assert.equal(lo.lastMet, "2026-12-08");
});

test("CSV（Excel の数式にならない・区切りを含む値）", () => {
  const csv = toCsv([rec({ note: '=HYPERLINK("x")', person: "山田, 太郎", createdAt: "2026-12-04T06:30:00.000Z" })], () => ({ tel: "043-000-0000" }));
  const [head, line] = csv.split("\r\n");
  assert.ok(head.startsWith("日付,時刻,方法,事業所名"));
  assert.ok(line.includes('"山田, 太郎"'));
  assert.ok(line.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(line.includes(",043-000-0000,"));
  assert.ok(line.endsWith("2026-12-04 15:30"));
});

test("ログインの印", async () => {
  const cfg = { password: "correct horse" };
  assert.equal(await checkPassword("correct horse", cfg), true);
  assert.equal(await checkPassword("correct hors", cfg), false);
  assert.equal(await checkPassword("", cfg), false);

  const now = Date.UTC(2026, 11, 4);
  const t = await createSession(cfg, now);
  assert.equal(await verifySession(t, cfg, now + 1000), true);
  // 30日を過ぎたら無効
  assert.equal(await verifySession(t, cfg, now + 31 * 86400_000), false);
  // パスワードを変えたら全員ログアウト
  assert.equal(await verifySession(t, { password: "new one" }, now), false);
  // 鍵（AUTH_SECRET）が違えば無効
  assert.equal(await verifySession(t, { password: "correct horse", secret: "s" }, now), false);
  const ts = await createSession({ password: "correct horse", secret: "s" }, now);
  assert.equal(await verifySession(ts, { password: "correct horse", secret: "s" }, now), true);
  // 期限を書き換えたら署名が合わない
  const [v, exp, sig] = t.split(".");
  assert.equal(await verifySession(`${v}.${Number(exp) + 999999}.${sig}`, cfg, now), false);
  assert.equal(await verifySession("v1.1.abc", cfg, now), false);
  assert.equal(await verifySession(undefined, cfg, now), false);
});

test("ログイン後の戻り先は、このサイトの中だけ", () => {
  assert.equal(safeNext("/"), "/");
  assert.equal(safeNext("/?x=1"), "/?x=1");
  assert.equal(safeNext("//evil.example"), "/");
  assert.equal(safeNext("/\\evil.example"), "/");
  assert.equal(safeNext("https://evil.example"), "/");
  assert.equal(safeNext("/login"), "/");
  assert.equal(safeNext(null), "/");
});

test("月ごとの記録", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-05", -13), "2025-04");
  assert.equal(fmtMonth("2026-03"), "2026年3月");
  const m = monthSummary([
    rec({ id: "1", nos: ["1"], handed: "名刺、パンフレット", by: "小川" }),
    rec({ id: "2", nos: ["1"], handed: "名刺", absent: true, by: "小川" }),
    rec({ id: "3", nos: ["2"], by: "田中" }),
  ]);
  assert.equal(m.count, 3);
  assert.equal(m.offices, 2);
  assert.equal(m.met, 2);
  assert.equal(m.absent, 1);
  assert.deepEqual(m.handed, [["名刺", 2], ["パンフレット", 1]]);
  assert.deepEqual(m.by, [["小川", 2], ["田中", 1]]);
});

test("報告書の中身", () => {
  const offices = [
    { id: "a", name: "ケアプランA", numbers: ["1270100001"], categories: ["cm" as const] },
    { id: "b", name: "相談B", numbers: ["1270100002"], categories: ["cs" as const, "dv" as const] },
  ];
  const records = [
    rec({ id: "1", date: "2026-12-10", time: "14:00", handed: "名刺", by: "小川" }),
    rec({ id: "2", date: "2026-12-03", nos: ["1270100002"], officeName: "相談B", absent: true, by: "田中" }),
    rec({ id: "3", date: "2026-11-30", by: "小川" }),
    rec({ id: "4", date: "2026-12-10", time: "09:00", nos: ["9999999999"], officeName: "閉じた所", by: "小川" }),
  ];
  const r = buildReport(records, offices, { month: "2026-12", company: "テスト", today: "2026-12-31" });
  assert.deepEqual(
    r.rows.map((x) => [x.date, x.time ?? "", x.officeName, x.category ?? ""]),
    [
      ["2026-12-03", "", "相談B", "相談支援"],
      ["2026-12-10", "09:00", "閉じた所", ""],
      ["2026-12-10", "14:00", "ケアプランA", "居宅介護支援"],
    ],
  );
  assert.equal(r.summary.count, 3);
  assert.equal(r.summary.absent, 1);
  assert.deepEqual(r.byCategory.find(([k]) => k === "その他"), ["その他", 1]);
  const mine = buildReport(records, offices, { month: "2026-12", by: "小川", company: "テスト", today: "2026-12-31" });
  assert.equal(mine.rows.length, 2);
  assert.equal(reportFileName("2026-12", "小川 太郎"), "営業活動報告書_2026年12月_小川太郎.pdf");
  assert.equal(reportFileName("2026-03"), "営業活動報告書_2026年3月.pdf");
});

test("1回分の報告書の中身", () => {
  const offices = [{ id: "a", name: "ケアプランA", numbers: ["1270100001"], categories: ["cm" as const], address: "千葉市花見川区1-1", tel: "043-000-0000" }];
  const records = [
    rec({ id: "1", date: "2026-10-01", absent: true }),
    rec({ id: "2", date: "2026-11-01", handed: "名刺、パンフレット" }),
    rec({ id: "3", date: "2026-12-05", time: "10:00", handed: "名刺、手土産", by: "小川" }),
    rec({ id: "4", date: "2026-12-20" }),
    rec({ id: "5", date: "2026-11-15", nos: ["1270100002"], officeName: "別の所" }),
  ];
  const v = buildVisitReport(records, offices, { id: "3", company: "テスト", today: "2026-12-06" });
  assert.ok(v);
  assert.equal(v.visitNo, 3);
  assert.deepEqual(v.history.map((h) => h.date), ["2026-11-01", "2026-10-01"]);
  assert.deepEqual(v.row.handed, ["名刺", "手土産"]);
  assert.equal(v.row.category, "居宅介護支援");
  assert.equal(v.office?.address, "千葉市花見川区1-1");
  assert.equal(buildVisitReport(records, offices, { id: "nope", company: "テスト", today: "2026-12-06" }), null);
  assert.equal(visitFileName("2026-12-05", "ケアプラン A/B"), "営業訪問報告書_2026-12-05_ケアプランAB.pdf");
});

test("所感・次回への申し送り", () => {
  const base = { nos: ["1270100001"], officeName: "ケアプランA", date: "2026-12-05", kind: "visit" };
  const ok = sanitizeInput({ ...base, followup: "  来月また伺う\u0007  " });
  assert.ok(ok.ok);
  assert.equal(ok.ok && ok.value.followup, "来月また伺う");
  const empty = sanitizeInput({ ...base, followup: "   " });
  assert.ok(empty.ok && !("followup" in empty.value));
  const long = sanitizeInput({ ...base, followup: "あ".repeat(1500) });
  assert.equal(long.ok && long.value.followup?.length, 1000);
  const csv = toCsv([rec({ followup: "再訪する" })]);
  assert.match(csv.split("\r\n")[0], /所感・次回への申し送り/);
  assert.match(csv.split("\r\n")[1], /再訪する/);
});

test("右上の検索はケアマネ・相談支援だけ", () => {
  assert.equal(isSearchTarget({ categories: ["cm"] }), true);
  assert.equal(isSearchTarget({ categories: ["hh", "cs"] }), true);
  assert.equal(isSearchTarget({ categories: ["hh", "vn"] }), false);
  assert.equal(isSearchTarget({ categories: ["dv"] }), false);
});
