import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { COMPANY_NAME } from "@/config";
import type { OfficeData } from "@/lib/offices";
import { buildReport, buildVisitReport, reportFileName, visitFileName } from "@/lib/report";
import { todayIso } from "@/lib/sales";
import { renderReportPdf, renderVisitPdf } from "@/lib/server/report-pdf";
import { isLoggedIn } from "@/lib/server/request";
import { snapshot, StoreNotConfigured } from "@/lib/server/store";

/**
 * 営業活動報告書（PDF）
 *  GET /api/report?month=2026-12            … その月の全員の記録
 *  GET /api/report?month=2026-12&by=小川    … 記録した人で絞る
 *  GET /api/report?id=記録のid              … その1回分の営業訪問報告書
 *  &dl=1 を付けると「ダウンロード」として返す（付けなければ画面で開く）
 *
 * 記録は Redis から、事業所の種類は public/data/offices.json から読む（どちらもサーバーの中）。
 * 書体と offices.json は next.config.ts の outputFileTracingIncludes でこの API に同梱している。
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function pdfResponse(pdf: Uint8Array, name: string, download: boolean) {
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="report.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(req: NextRequest) {
  if (!(await isLoggedIn(req))) return fail("ログインしてください", 401);
  const q = req.nextUrl.searchParams;
  const id = q.get("id");
  const month = q.get("month") ?? "";
  if (id !== null) {
    if (!/^[\w-]{1,64}$/.test(id)) return fail("記録の指定が正しくありません", 400);
  } else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail("月の形が正しくありません（例：2026-12）", 400);
  const by = (q.get("by") ?? "").trim().slice(0, 40) || undefined;

  let records;
  try {
    records = (await snapshot()).records ?? [];
  } catch (e) {
    if (e instanceof StoreNotConfigured) return fail(e.message, 503);
    console.error(e);
    return fail("記録の保存先に接続できませんでした。少し待ってからやり直してください。", 502);
  }
  const data = JSON.parse(await readFile(path.join(process.cwd(), "public/data/offices.json"), "utf8")) as OfficeData;
  const download = q.get("dl") === "1";

  if (id !== null) {
    const visit = buildVisitReport(records, data.offices, { id, company: COMPANY_NAME, today: todayIso() });
    if (!visit) return fail("この記録は見つかりませんでした（消された可能性があります）", 404);
    return pdfResponse(await renderVisitPdf(visit), visitFileName(visit.row.date, visit.row.officeName), download);
  }
  const report = buildReport(records, data.offices, { month, by, company: COMPANY_NAME, today: todayIso() });
  return pdfResponse(await renderReportPdf(report), reportFileName(month, by), download);
}
