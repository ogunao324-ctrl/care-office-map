import type { CategoryId } from "./offices";

/**
 * 右上の検索（事業所名で探す）の対象：ケアマネ（居宅介護支援）と相談支援の事業所だけ
 * （営業先だけを探せばよいので。2026-12-08、ユーザーの指示）
 */
export const SEARCH_CATEGORIES: CategoryId[] = ["cm", "cs"];

export function isSearchTarget(o: { categories: CategoryId[] }): boolean {
  return o.categories.some((c) => SEARCH_CATEGORIES.includes(c));
}
