// 번역(i18n): 한국어 원문이 사전의 키다. 사전이 없는 언어(ko)에서는 원문을 그대로 돌려준다.
//   tr("내 나무")
//   tr("{name}이(가) 오늘 {kg}kg을 들이마셨어요", { name, kg })
// - {변수}는 vars 값으로 바뀐다. 변수 바로 뒤의 "이(가)·은(는)·을(를)·과(와)·으로(로)·이에요(예요)" 같은
//   조사 표기는 앞말의 받침에 맞게 하나만 남긴다(한국어 사전이 없을 때만 쓰이고, 다른 언어 문장에는 없다).
// - 원본(전주) 저장소에 그대로 가져가도 사전 없이 동작하므로 화면이 바뀌지 않는다. 언어는 js/region.js가 정한다.
import { LANG, REGION } from "./region.js";
import en from "../i18n/en.js";

const DICTS = { en };
const LOCALES = { ko: "ko-KR", en: "en-US" };
let lang = "ko", dict = null;
/** 사전에 없는 키(개발 중 확인용). tests/web_i18n.mjs가 정적으로도 검사한다 */
export const missing = new Set();

export function setLang(code) {
  lang = code === "ko" || DICTS[code] ? code : "ko";
  dict = DICTS[lang] || null;
  if (typeof document !== "undefined") document.documentElement.lang = lang;
  return lang;
}
export const currentLang = () => lang;
export const locale = () => LOCALES[lang] || "ko-KR";

// ---------- 한국어 조사 ----------
const JOSA = /^([가-힣]{1,3})\(([가-힣]{1,3})\)/;
const DIGIT_FINAL = [true, true, false, true, false, false, true, true, true, false]; // 영·일·이·삼·사·오·육·칠·팔·구
/** 받침이 있으면 true, ㄹ 받침이면 "ㄹ", 없으면 false */
export function finalSound(word) {
  const s = String(word ?? "").replace(/[\s)\]'"”’]+$/, "");
  if (!s) return false;
  const ch = s[s.length - 1], code = ch.charCodeAt(0) - 0xac00;
  if (code >= 0 && code < 11172) { const f = code % 28; return f === 0 ? false : f === 8 ? "ㄹ" : true; }
  if (/[0-9]/.test(ch)) return DIGIT_FINAL[Number(ch)];
  if (/[lmnrLMNR]/.test(ch)) return true; // 영문 낱말: 대략 받침 소리로 끝나는 글자
  return false;
}
/** josa("벚나무", "이에요", "예요") → "벚나무예요" */
export function josa(word, withFinal, withoutFinal) {
  const f = finalSound(word);
  if (withFinal === "으로" && f === "ㄹ") return word + withoutFinal;
  return word + (f ? withFinal : withoutFinal);
}

/** "{name}이(가) …"에 vars를 채우고 조사 표기를 하나로 고른다 */
export function fill(template, vars) {
  if (!vars) return template;
  const re = /\{([A-Za-z_$][\w$]*)\}/g;
  let out = "", last = 0, m;
  while ((m = re.exec(template))) {
    out += template.slice(last, m.index);
    let val = vars[m[1]];
    if (val === undefined && GLOBALS[m[1]]) val = GLOBALS[m[1]]();
    const text = val === undefined || val === null ? "" : String(val);
    last = re.lastIndex;
    const j = JOSA.exec(template.slice(last));
    if (j) { out += josa(text, j[1], j[2]); last += j[0].length; } else out += text;
  }
  return out + template.slice(last);
}

// 지역에 묶인 공통 변수: 문장 안의 {city}·{agency}·{edition}·{registry}·{tz}는 vars에 없어도 지역 설정에서 채운다
const GLOBALS = {
  city: () => tr(REGION.name), cityFull: () => tr(REGION.city), agency: () => tr(REGION.source.agency), edition: () => tr(REGION.source.edition),
  registry: () => tr(REGION.source.registry), tz: () => tr(REGION.tzLabel), areaUnit: () => tr(REGION.adminUnits.area), legalUnit: () => tr(REGION.adminUnits.legal),
};

/** 번역. 사전에 없으면 원문(한국어)을 돌려주고 missing에 적어 둔다(한글이 든 키만) */
export function tr(key, vars) {
  let s = key;
  if (dict) { const v = dict[key]; if (v !== undefined) s = v; else if (/[가-힣]/.test(key)) missing.add(key); }
  if (REGION.rewrite) for (const [re, to] of REGION.rewrite) s = s.replace(re, to); // 지역별 표현 고치기(regions/*.js rewrite)
  return vars || s.includes("{") ? fill(s, vars || {}) : s;
}

// 미리 써 둔 HTML에는 원본 지역(전주)의 이름이 박혀 있다. 번역 전에 지역 변수로 바꿔 두면 다른 지역에서도 그 지역 이름이 들어간다.
const SOURCE_REGION = [["전주시", "{cityFull}"], ["전주", "{city}"], ["산림청", "{agency}"]];
/** "전주 현황" → "{city} 현황". 사전 키도 이 형태로 둔다 */
export const normalizeSource = text => SOURCE_REGION.reduce((t, [from, to]) => t.split(from).join(to), text);

// ---------- 정적 HTML 번역 ----------
const ATTRS = ["aria-label", "placeholder", "title", "alt", "content"];
/** index.html처럼 미리 써 둔 글(텍스트 노드·aria-label 등)을 사전으로 바꾼다. 키는 한국어 원문 그대로 */
export function translateDOM(root = typeof document !== "undefined" ? document : null) {
  if (!root) return;
  // 한글이 든 글만 다룬다. 사전이 없어도(ko) 지역 이름은 바꿔 넣는다. 사전에 없으면 원문 그대로
  const conv = text => { const key = normalizeSource(text); const v = dict?.[key]; return v !== undefined ? fill(v, {}) : key.includes("{") ? fill(key, {}) : text; };
  const doc = root.ownerDocument || root;
  const walker = doc.createTreeWalker(root.body || root, 4 /* SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const key = n.nodeValue.trim();
    if (key && /[가-힣]/.test(key)) n.nodeValue = n.nodeValue.replace(key, conv(key));
  }
  const scope = root.querySelectorAll ? root : doc;
  for (const e of scope.querySelectorAll(ATTRS.map(a => `[${a}]`).join(","))) {
    for (const a of ATTRS) { const v = e.getAttribute(a); if (v && /[가-힣]/.test(v)) e.setAttribute(a, conv(v)); }
  }
  const title = doc.querySelector?.("title");
  if (title && /[가-힣]/.test(title.textContent)) doc.title = conv(title.textContent.trim());
}

setLang(LANG);
