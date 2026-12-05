/**
 * 営業活動報告書（PDF・A4縦）を描く。サーバーでだけ動く（/api/report）。
 *
 * 書体は Noto Sans JP（SIL Open Font License。src/server-assets/fonts/）。
 * 1書体 5MB あるので、報告書に出てくる文字だけを切り出して（subset-font）埋め込む。
 * pdf-lib 自身の切り出し（embedFont の subset）は大きな日本語の書体で文字が抜けるので使わない。
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import subsetFont from "subset-font";
import type { ReportData, ReportRow } from "@/lib/report";

const FONT_DIR = path.join(process.cwd(), "src/server-assets/fonts");

// A4（pt）
const W = 595.28;
const H = 841.89;
const M = 40;
const CW = W - M * 2;
const FOOT = 28;

const INK = rgb(0.11, 0.13, 0.15);
const GRAY = rgb(0.42, 0.45, 0.48);
const LINE = rgb(0.72, 0.75, 0.78);
const HEAD_BG = rgb(0.92, 0.95, 0.95);
const ACCENT = rgb(0.12, 0.55, 0.5);
const ABSENT = rgb(0.72, 0.5, 0.02);

const WEEK = "日月火水木金土";

function ymd(iso: string): [number, number, number] {
  const [y, m, d] = iso.split("-").map(Number);
  return [y, m, d];
}
const jpDate = (iso: string) => {
  const [y, m, d] = ymd(iso);
  return `${y}年${m}月${d}日`;
};
const shortDay = (iso: string) => {
  const [y, m, d] = ymd(iso);
  return `${m}/${d}（${WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`;
};
const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** 行頭に来ないようにする文字（前の行にぶら下げる） */
const NO_HEAD = "、。，．,.)）」』】〕・ーっゃゅょッャュョ！？!?：:";

/** 幅に収まるように1文字ずつ折り返す（日本語は単語の区切りが無いので文字単位） */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r/g, "").split("\n")) {
    let line = "";
    for (const ch of [...para]) {
      const next = line + ch;
      if (line && font.widthOfTextAtSize(next, size) > width && !NO_HEAD.includes(ch)) {
        out.push(line);
        line = ch;
      } else {
        line = next;
      }
    }
    out.push(line);
  }
  return out;
}

type Fonts = { r: PDFFont; b: PDFFont };

/** 報告書に出てくる文字（見出し・表の題・数字・中身）。これだけを書体から切り出す */
const FIXED_TEXT =
  "営業活動報告書事業所対象期間担当者作成日管理者確認全員1.実績のまとめ2.訪問の記録3.所感・来月の方針訪問件数に会えた不在訪問した" +
  "か所件先の内訳渡した物担当別なしNo.日付内容反応記録者結果面会この月はありません続きはアプリで見てください（）〜：・/、" +
  "日月火水木金土年　" +
  " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~…";

function textOf(d: ReportData): string {
  const parts: string[] = [FIXED_TEXT, d.company, d.by ?? ""];
  for (const [k] of d.byCategory) parts.push(k);
  for (const [k] of d.summary.handed) parts.push(k);
  for (const [k] of d.summary.by) parts.push(k);
  for (const r of d.rows) parts.push(r.officeName, r.category ?? "", r.person ?? "", r.handed.join("、"), r.note ?? "", r.by ?? "", r.time ?? "");
  return [...new Set([...parts.join("")])].join("");
}

async function loadFonts(doc: PDFDocument, text: string): Promise<Fonts> {
  doc.registerFontkit(fontkit);
  const [reg, bold] = await Promise.all([
    readFile(path.join(FONT_DIR, "NotoSansJP-Regular.ttf")),
    readFile(path.join(FONT_DIR, "NotoSansJP-Bold.ttf")),
  ]);
  const [rs, bs] = await Promise.all([
    subsetFont(reg, text, { targetFormat: "truetype" }),
    subsetFont(bold, text, { targetFormat: "truetype" }),
  ]);
  return { r: await doc.embedFont(rs, { subset: false }), b: await doc.embedFont(bs, { subset: false }) };
}

/** 上端の y（ページの上からではなく pdf の座標）に、その大きさの文字を置く */
function text(page: PDFPage, s: string, x: number, top: number, size: number, font: PDFFont, color = INK) {
  page.drawText(s, { x, y: top - size * 0.9, size, font, color });
}

function rect(page: PDFPage, x: number, top: number, w: number, h: number, opts: { fill?: ReturnType<typeof rgb>; border?: boolean } = {}) {
  page.drawRectangle({
    x,
    y: top - h,
    width: w,
    height: h,
    color: opts.fill,
    borderColor: opts.border === false ? undefined : LINE,
    borderWidth: opts.border === false ? 0 : 0.6,
  });
}

type Col = { title: string; w: number; center?: boolean };
const COLS: Col[] = [
  { title: "No.", w: 20, center: true },
  { title: "日付", w: 48 },
  { title: "訪問先", w: 108 },
  { title: "担当者", w: 62 },
  { title: "渡した物", w: 66 },
  { title: "結果", w: 30, center: true },
  { title: "内容・反応", w: 144 },
  { title: "記録者", w: 37 },
];

const FS = 8; // 表の文字の大きさ
const LH = FS * 1.45;
const PAD = 4;

type Line = { s: string; small?: boolean; color?: ReturnType<typeof rgb>; bold?: boolean };

function cells(r: ReportRow, i: number, f: Fonts): Line[][] {
  const w = (c: number) => COLS[c].w - PAD * 2;
  const lines = (s: string, c: number, opt: Omit<Line, "s"> = {}) => wrap(s, f.r, opt.small ? FS - 1.5 : FS, w(c)).map((x) => ({ s: x, ...opt }));
  return [
    [{ s: String(i + 1) }],
    [{ s: shortDay(r.date) }, ...(r.time ? [{ s: r.time, small: true, color: GRAY }] : [])],
    [...lines(r.officeName, 2), ...(r.category ? lines(r.category, 2, { small: true, color: GRAY }) : [])],
    lines(r.person ?? "", 3),
    // 渡した物は1行に1つ（途中で折れて読みにくくならないように）
    r.handed.flatMap((h) => lines(h, 4)),
    [r.absent ? { s: "不在", color: ABSENT, bold: true } : { s: "面会" }],
    lines(r.note ?? "", 6),
    lines(r.by ?? "", 7),
  ];
}

export async function renderReportPdf(d: ReportData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const [y0, m0] = ymd(`${d.month}-01`);
  doc.setTitle(`営業活動報告書 ${y0}年${m0}月${d.by ? ` ${d.by}` : ""}`);
  doc.setCreator("つむぐ営業マップ");
  doc.setProducer("つむぐ営業マップ");
  const f = await loadFonts(doc, textOf(d));

  const pages: PDFPage[] = [];
  const newPage = () => {
    const p = doc.addPage([W, H]);
    pages.push(p);
    return p;
  };
  let page = newPage();
  let y = H - M;

  // ---------- 見出し ----------
  const title = "営業活動報告書";
  text(page, title, (W - f.b.widthOfTextAtSize(title, 20)) / 2, y, 20, f.b);
  y -= 30;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.2, color: ACCENT });
  y -= 12;

  // 左：事業所・期間・担当・作成日　右：確認の印の欄
  const info: [string, string][] = [
    ["事業所", d.company],
    ["対象期間", `${y0}年${m0}月1日〜${m0}月${lastDay(d.month)}日`],
    ["担当者", d.by ?? "全員"],
    ["作成日", jpDate(d.created)],
  ];
  info.forEach(([k, v], i) => {
    text(page, k, M, y - i * 16, 9, f.b, GRAY);
    text(page, v, M + 52, y - i * 16, 9.5, f.r);
  });
  const stamps = ["管理者", "確認", "担当"];
  const sw = 52;
  stamps.forEach((s, i) => {
    const x = W - M - sw * (stamps.length - i);
    rect(page, x, y, sw, 14, { fill: HEAD_BG });
    text(page, s, x + (sw - f.r.widthOfTextAtSize(s, 8)) / 2, y - 3, 8, f.r, GRAY);
    rect(page, x, y - 14, sw, 46);
  });
  y -= 76;

  const heading = (s: string) => {
    page.drawRectangle({ x: M, y: y - 13, width: 3, height: 13, color: ACCENT });
    text(page, s, M + 8, y, 11.5, f.b);
    y -= 22;
  };

  // ---------- 1. 実績のまとめ ----------
  heading("1. 実績のまとめ");
  const s = d.summary;
  const tiles: [string, number, string][] = [
    ["訪問件数", s.count, "件"],
    ["担当者に会えた", s.met, "件"],
    ["不在", s.absent, "件"],
    ["訪問した事業所", s.offices, "か所"],
  ];
  const tw = CW / tiles.length;
  tiles.forEach(([k, n, unit], i) => {
    const x = M + tw * i;
    rect(page, x, y, tw, 16, { fill: HEAD_BG });
    text(page, k, x + (tw - f.r.widthOfTextAtSize(k, 8.5)) / 2, y - 3.5, 8.5, f.r, GRAY);
    rect(page, x, y - 16, tw, 32);
    const num = String(n);
    const nw = f.b.widthOfTextAtSize(num, 16) + 2 + f.r.widthOfTextAtSize(unit, 8.5);
    text(page, num, x + (tw - nw) / 2, y - 22, 16, f.b, i === 2 && n > 0 ? ABSENT : INK);
    text(page, unit, x + (tw - nw) / 2 + f.b.widthOfTextAtSize(num, 16) + 2, y - 29, 8.5, f.r, GRAY);
  });
  y -= 48 + 8;

  const kv: [string, string][] = [
    ["訪問先の内訳", d.byCategory.map(([k, n]) => `${k} ${n}件`).join("・") || "なし"],
    ["渡した物", s.handed.map(([k, n]) => `${k} ${n}`).join("・") || "なし"],
  ];
  if (!d.by && s.by.length) kv.push(["担当者別", s.by.map(([k, n]) => `${k} ${n}件`).join("・")]);
  const kw = 80;
  for (const [k, v] of kv) {
    const ls = wrap(v, f.r, 9, CW - kw - PAD * 2);
    const h = Math.max(18, ls.length * 13 + 6);
    rect(page, M, y, kw, h, { fill: HEAD_BG });
    rect(page, M + kw, y, CW - kw, h);
    text(page, k, M + PAD + 2, y - (h - 9) / 2, 8.5, f.r, GRAY);
    ls.forEach((l, i) => text(page, l, M + kw + PAD + 2, y - 4.5 - i * 13, 9, f.r));
    y -= h;
  }
  y -= 18;

  // ---------- 2. 訪問の記録 ----------
  heading(`2. 訪問の記録（${d.rows.length}件）`);
  const bottom = M + FOOT;
  const tableHead = () => {
    let x = M;
    for (const c of COLS) {
      rect(page, x, y, c.w, 16, { fill: HEAD_BG });
      const tx = c.center ? x + (c.w - f.b.widthOfTextAtSize(c.title, 7.5)) / 2 : x + PAD;
      text(page, c.title, tx, y - 4, 7.5, f.b, GRAY);
      x += c.w;
    }
    y -= 16;
  };
  if (!d.rows.length) {
    text(page, "この月の記録はありません。", M + 4, y, 9.5, f.r, GRAY);
    y -= 20;
  } else {
    tableHead();
    d.rows.forEach((r, i) => {
      let cs = cells(r, i, f);
      const maxLines = Math.floor((H - M - 16 - bottom - PAD * 2) / LH);
      // 1ページに入りきらないほど長い内容は切って、続きはアプリで見てもらう
      cs = cs.map((c) => (c.length > maxLines ? [...c.slice(0, maxLines - 1), { s: "…（続きはアプリで見てください）", color: GRAY }] : c));
      const h = Math.max(...cs.map((c) => c.length)) * LH + PAD * 2;
      if (y - h < bottom) {
        page = newPage();
        y = H - M;
        tableHead();
      }
      let x = M;
      cs.forEach((c, ci) => {
        const col = COLS[ci];
        rect(page, x, y, col.w, h);
        c.forEach((l, li) => {
          const size = l.small ? FS - 1.5 : FS;
          const font = l.bold ? f.b : f.r;
          const tx = col.center ? x + (col.w - font.widthOfTextAtSize(l.s, size)) / 2 : x + PAD;
          text(page, l.s, tx, y - PAD - li * LH - (FS - size) / 2, size, font, l.color ?? INK);
        });
        x += col.w;
      });
      y -= h;
    });
    y -= 18;
  }

  // ---------- 3. 所感・来月の方針（手書き・追記用の空欄） ----------
  const boxH = 120;
  if (y - 22 - boxH < bottom) {
    page = newPage();
    y = H - M;
  }
  heading("3. 所感・来月の方針");
  rect(page, M, y, CW, boxH);
  for (let i = 1; i < 6; i++) {
    const ly = y - (boxH / 6) * i;
    page.drawLine({ start: { x: M + 8, y: ly }, end: { x: W - M - 8, y: ly }, thickness: 0.4, color: rgb(0.85, 0.87, 0.89) });
  }

  // ---------- 下の余白：題と頁 ----------
  const foot = `${d.company}　営業活動報告書（${y0}年${m0}月${d.by ? `・${d.by}` : ""}）`;
  pages.forEach((p, i) => {
    text(p, foot, M, M - 4, 7.5, f.r, GRAY);
    const pn = `${i + 1} / ${pages.length}`;
    text(p, pn, W - M - f.r.widthOfTextAtSize(pn, 7.5), M - 4, 7.5, f.r, GRAY);
  });

  return doc.save();
}
