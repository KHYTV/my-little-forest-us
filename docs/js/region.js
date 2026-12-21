// 지역 설정: 배포 하나에 지역 하나(DEFAULT_REGION). 지명·좌표·주소 규칙·지도 링크·수종표처럼 지역에 묶인 값은
// 전부 regions/<지역>.js에 있고, 코드(js/*.js)는 REGION을 통해서만 읽는다. 시험할 때는 ?region=reno&lang=en 으로 바꿀 수 있다.
import jeonju from "../regions/jeonju.js";
import reno from "../regions/reno.js";

export const REGIONS = { jeonju, reno };
const DEFAULT_REGION = "jeonju";
const DEFAULT_LANG = "en"; // 배포(브라우저)의 기본 언어. null이면 지역의 언어(ko). 미국판은 영어 UI가 기본이다

const inBrowser = typeof location !== "undefined";
const q = inBrowser ? new URLSearchParams(location.search) : new URLSearchParams();
export const REGION = REGIONS[q.get("region")] || REGIONS[DEFAULT_REGION];
// Node(테스트)에서는 데이터의 언어(ko)로 돌고, WG_LANG=en 으로 바꿀 수 있다
export const LANG = q.get("lang") || (inBrowser ? DEFAULT_LANG : globalThis.process?.env?.WG_LANG) || REGION.lang;

/** 지역 범위(bbox) 안인가 */
export function insideRegion(lon, lat) {
  const [w, s, e, n] = REGION.bbox;
  return lon >= w && lon <= e && lat >= s && lat <= n;
}
/** 지역 데이터 파일 경로: data("trees.json") → "data/trees.json" 또는 "data/reno/trees.json" */
export const data = file => `${REGION.dataDir}${file}`;
