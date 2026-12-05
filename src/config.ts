/**
 * このアプリの前提（自社の場所と、拾う範囲）
 *
 * 距離はすべて「自社」から測る。自社の座標は、公表データの中に
 * 1. 自社の住所（SELF_ADDRESS_KEY を含む住所）が見つかればその座標
 * 2. 無ければ、同じ建物（SELF_BUILDING_KEY を含む住所）の事業所の座標
 * 3. それも無ければ FALLBACK_CENTER（浪花町の町の代表点）
 * を使う。
 */

export const OFFICE_ADDRESS = "千葉県千葉市花見川区浪花町98-44 メゾンセレーザ102";

/** 住所を寄せた（normAddr）あとに、この文字列を含めば自社とみなす */
export const SELF_ADDRESS_KEY = "浪花町98-44";

/**
 * 自社が公表データに見つからないとき、同じ建物の事業所の座標を中心に使う。
 * 2026-10-13 時点では自社は載っておらず、同じ建物に「えるさぽ訪問看護ステーション」
 * （住所は「浪花町908-44 メゾンセレーザ202」で載っている）がある。
 * この建物名を含む事業所は自社扱いにはしない（別の事業所なので）。
 */
export const SELF_BUILDING_KEY = "メゾンセレーザ";

/**
 * 公表データに自社が見つからないときの中心。
 * 国土地理院の住所検索で「千葉市花見川区浪花町」を引いた代表点（2026-10-13）。
 */
export const FALLBACK_CENTER = { lat: 35.657246, lng: 140.066086 };

/** 取得時に残す範囲（自社からの直線距離 km）。画面の距離の選択肢の最大値と揃える */
export const MAX_KM = 10;

/** 画面の距離の選択肢（km） */
export const RADII = [1, 2, 3, 5, 10] as const;
/** 2026-12-05 に 3km から 5km へ（ユーザーの指示） */
export const DEFAULT_RADIUS = 5;

/** 需要と競合：各マスの中心から何 km 以内の人口と事業所を数えるか */
export const GAP_RADIUS_KM = 2;

/** 競合の動き：自社の近くで新しく載った事業所をお知らせする範囲（km）と、対象の種類（自社と同じサービス） */
export const ALERT_RADIUS_KM = 2;
export const ALERT_CATEGORIES = ["hh", "dv"] as const;

/** 位置情報のない事業所でも、この区の住所なら一覧に残す */
export const HOME_WARD = "千葉市花見川区";

/** 住所がこれ以外の都道府県の事業所は、緯度経度が近くても捨てる（公表データの位置の付け間違い対策） */
export const HOME_PREF = "千葉県";

/** 報告書（PDF）に載せる自社の名前 */
export const COMPANY_NAME = "つむぐヘルパーステーション";
