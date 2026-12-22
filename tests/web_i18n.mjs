// 다국어(i18n) 검사: 코드·데이터·HTML의 한국어 원문 키가 모두 영어 사전에 있는지, {변수}가 맞는지, 감싸지 않은 한글 리터럴이 없는지, 조사 처리가 맞는지.
//   node tests/web_i18n.mjs
import { readFileSync, readdirSync } from "node:fs";
import en from "../docs/i18n/en.js";
import { tr, setLang, josa, fill, normalizeSource } from "../docs/js/i18n.js";
import { REGION } from "../docs/js/region.js";
import jeonju from "../docs/regions/jeonju.js";
import reno from "../docs/regions/reno.js";

const root = new URL("../", import.meta.url);
const read = p => readFileSync(new URL(p, root), "utf8");
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) failed++; };
const HAN = /[가-힣]/;

// 1) 코드의 tr("…") 키
const keys = new Map();
const add = (k, src) => { if (HAN.test(k) && !keys.has(k)) keys.set(k, src); };
const jsFiles = readdirSync(new URL("docs/js/", root)).filter(f => f.endsWith(".js") && !["i18n.js", "region.js"].includes(f));
for (const f of jsFiles) {
  const code = read(`docs/js/${f}`);
  for (const m of code.matchAll(/tr\("((?:[^"\\]|\\.)*)"/g)) add(JSON.parse(`"${m[1]}"`), f);
}
// 2) 지역 설정의 글자(지도 링크 이름·단위·출처·수종)
for (const R of [jeonju, reno]) {
  for (const v of [R.name, R.city, R.tzLabel, R.source.agency, R.source.edition, R.source.registry, R.source.idLabel, R.adminUnits.area, R.adminUnits.legal]) add(v, `regions/${R.id}`);
  for (const l of R.mapLinks({ lat: 0, lon: 0, label: "x" })) add(l.text, `regions/${R.id}`);
  add(R.directions({ lat: 0, lon: 0, label: "x" }).text, `regions/${R.id}`);
  for (const sp of Object.keys(R.species.archetype)) add(sp, `regions/${R.id}`);
}
// 3) activities.json 라벨
const ACT = JSON.parse(read("docs/data/activities.json"));
for (const g of ["care", "practice"]) for (const a of ACT[g]) for (const f of ["label", "hint", "per", "basis"]) if (a[f]) add(a[f], "activities.json");
for (const l of ACT.levels) add(l.name, "activities.json");
// 3b) summary.json 출처 표기(현황 화면)
for (const x of JSON.parse(read("docs/data/summary.json")).sources || []) { add(x.label, "summary.json"); add(x.license, "summary.json"); }
// 4) HTML 정적 글자
for (const f of ["docs/index.html", "docs/map.html"]) {
  const h = read(f);
  for (const m of h.matchAll(/>([^<>]*[가-힣][^<>]*)</g)) add(normalizeSource(m[1].trim()), f);
  for (const m of h.matchAll(/(?:aria-label|placeholder|title|alt|content)="([^"]*[가-힣][^"]*)"/g)) add(normalizeSource(m[1]), f);
}
const missing = [...keys].filter(([k]) => en[k] === undefined);
check(missing.length === 0, `영어 사전: 키 ${keys.size}개 중 빠진 것 ${missing.length}개 ${missing.slice(0, 5).map(([k, s]) => `[${s}] ${k.slice(0, 40)}`).join(" | ")}`);
const ph = s => new Set([...s.matchAll(/\{([A-Za-z_$][\w$]*)\}/g)].map(m => m[1]));
// 번역문은 키의 {변수}만 쓴다(안 쓰는 변수는 빼도 된다)
const badPh = Object.entries(en).filter(([k, v]) => { const a = ph(k); return [...ph(v)].some(x => !a.has(x)); });
check(badPh.length === 0, `번역문의 {변수}는 키에 있는 것만 쓴다 (어긋난 항목 ${badPh.length}개) ${badPh.slice(0, 3).map(([k]) => k.slice(0, 40)).join(" | ")}`);
const unused = Object.keys(en).filter(k => !keys.has(k));
console.log(`info 사전에만 있는 키 ${unused.length}개${unused.length ? ": " + unused.slice(0, 5).join(" | ") : ""}`);

// 5) 감싸지 않은 한글 문자열 리터럴(데이터 키로 쓰는 것만 허용)
const ALLOW = new Set(["기타", "도로 정보 없음", "은행나무", "느티나무", "팽나무", "회화나무", "참나무", "양버즘나무"]);
const bare = [];
for (const f of jsFiles) {
  let code = read(`docs/js/${f}`).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
  for (const m of code.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g)) {
    const lit = m[1] ?? m[2];
    if (!HAN.test(lit) || ALLOW.has(lit)) continue;
    if (code.slice(Math.max(0, m.index - 3), m.index) === "tr(") continue;
    if (/tr\("[^"]*$/.test(code.slice(Math.max(0, m.index - 400), m.index))) continue; // tr() 변수 자리의 중첩 문자열은 위 regex가 먼저 잡는다
    bare.push(`${f}: ${lit.slice(0, 40)}`);
  }
}
check(bare.length === 0, `tr()로 감싸지 않은 한글 리터럴 ${bare.length}개 ${bare.slice(0, 4).join(" | ")}`);

// 6) 조사·변수 채우기
setLang("ko");
check(tr("{name}과(와) 친구가 되었어요", { name: "느티" }) === "느티와 친구가 되었어요" && tr("{name}과(와) 친구가 되었어요", { name: "은행이" }) === "은행이와 친구가 되었어요"
  && tr("{name}이(가) 왔어요", { name: "솔" }) === "솔이 왔어요" && tr("{name}이(가) 왔어요", { name: "메타" }) === "메타가 왔어요", "한국어 조사(과/와, 이/가)가 받침에 맞게 붙는다");
check(josa("서울", "으로", "로") === "서울로" && josa("부산", "으로", "로") === "부산으로" && josa("3", "이", "가") === "3이" && josa("Zelky", "은", "는") === "Zelky는", "ㄹ 받침·숫자·영문 끝말 처리");
const CITY = REGION.id === "jeonju" ? "전주" : REGION.name; // WG_REGION=reno 로 돌릴 때도 맞게
check(tr("지금 {city}은(는) 맑음") === `지금 ${CITY}${/[가-힣]$/.test(CITY) ? "는" : "는"} 맑음`.replace("Reno는", "Reno는"), "{city} 같은 지역 공통 변수는 vars 없이도 채워진다");
setLang("en");
check(tr("{name}과(와) 친구가 되었어요", { name: "Zelky" }) === "You and Zelky are now friends", "영어 사전 문장에는 조사 표기가 없다");
check(tr("{city} 현황") === `${REGION.id === "jeonju" ? "Jeonju" : REGION.name} today` && tr("벚나무") === "Cherry", "영어: 지역 이름·수종 이름 번역");
check(fill("{a}{b}", { a: 1, b: null }) === "1", "fill: null 변수는 빈칸");
check(normalizeSource("전주 현황") === "{city} 현황" && normalizeSource("contributors · 전주시 경계") === "contributors · {cityFull} 경계" && tr(normalizeSource("전주 현황")) === `${REGION.id === "jeonju" ? "Jeonju" : REGION.name} today`, "HTML의 '전주'는 {city}로 정규화돼 지역마다 바뀐다");
setLang("ko");

console.log(failed ? `\n${failed}개 실패` : "\n다국어 모두 통과");
process.exit(failed ? 1 : 0);
