// 우리동네가로수 화면 흐름: 인트로 → 전주 현황 → 동네 찾기 → 나무 SNS(프로필·대화·기록)
import { treeSVG, archetype, seasonForDate, moodFor, hashSeed, signatureColor } from "./characters.js";
import { dailyUptake, dailyWeight, cumulativeThisYear, uptakeBetween, yearProfile, dayOfYear, seasonWindow } from "./daily.js";
import { nearestTrees, searchPlaces, geocode, reverseGeocode, locate, distanceM } from "./geo.js";
import { REGION, insideRegion, data } from "./region.js";
import { createMiniMap } from "./minimap.js";
import { openArea, showArea, paintArea, clearArea, areaAt } from "./area.js";
import { nearestAny, resolveQuery } from "./geo.js";
import { createSearchBox, kindLabel } from "./search.js";
import { fetchWeather, weatherLabel, careSuggestions } from "./weather.js";
import { db, compressImage } from "./db.js";
import { greeting, proactive, reply, reaction, josa } from "./talk.js";
import { estimateForm } from "./treeform.js";
import { circumferenceToDbh } from "./carbon.js";
import * as cloud from "./cloud.js";
import { renderProfileScreen } from "./profile.js";
import { initFriends, attachFriendsMap, syncFriends, focusFriend } from "./friends.js";
import * as reg from "./register.js";
import { photoField } from "./camera.js";
import { isMemo, syncable, treePhotos, isProof, cutText, infoButton, openMemo, deleteMemo, explainOnce } from "./records.js";
import * as guide from "./guide.js";
import * as community from "./community.js";
import { initSheet } from "./sheet.js";
import { isConifer } from "./characters.js";
import { tr, locale, translateDOM } from "./i18n.js";

const $ = sel => document.querySelector(sel);
const nf = (v, d = 0) => Number(v).toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d });
const kg = v => (Math.abs(v) < 10 ? nf(v, 1) : nf(v, 0));
// 1kg 미만은 g으로 보여 준다 → [값, 단위]
const mass = v => (Math.abs(v) < 1 ? [nf(v * 1000), "g"] : [kg(v), "kg"]);
const massText = v => mass(v).join("");
const token = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k);
  return e;
}
const svg = markup => { const s = el("span", { class: "svgwrap" }); s.innerHTML = markup; return s.firstElementChild; };
const DAY = 86400000;
const NICKNAMES = { ginkgo: [tr("은행이"), tr("노랑이"), tr("부채")], cherry: [tr("벚꽃이"), tr("분홍이"), tr("봄이")], zelkova: [tr("느티"), tr("그늘이"), tr("우산")], fringe: [tr("이팝이"), tr("쌀밥이"), tr("하양이")],
  maple: [tr("단풍이"), tr("빨강이"), tr("별잎")], plane: [tr("버즘이"), tr("얼룩이"), tr("넓적이")], conifer: [tr("메타"), tr("키다리"), tr("뾰족이")], juniper: [tr("향이"), tr("초록이")], cedar: [tr("시다"), tr("늘푸른")],
  pine: [tr("솔이"), tr("소나무"), tr("늘솔")], persimmon: [tr("감이"), tr("주황이"), tr("홍시")], oak: [tr("도토리"), tr("참이")], willow: [tr("버들이"), tr("늘어진")], locust: [tr("아까시"), tr("꿀꽃")],
  goldenrain: [tr("모감주"), tr("노랑꽃")], magnolia: [tr("목련이"), tr("하얀이")], generic: [tr("나무"), tr("친구"), tr("초록이")] };

let T, S, P, FORM, PLACES, ACT, weather = null;
const season = seasonForDate();
const state = { my: [], posts: [], near: { center: null, label: "", results: [], picked: null, radius: 300 }, profile: null };
let tickTimer = null, pollTimer = null;

async function loadJSON(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return r.json();
}

async function main() {
  translateDOM();
  try {
    [S, P, FORM, PLACES, ACT] = await Promise.all([loadJSON(data("summary.json")), loadJSON(data("params.json")), loadJSON(data("tree_form.json")),
      loadJSON(data("gazetteer.json")), loadJSON(data("activities.json"))]);
  } catch (e) {
    toast(tr("데이터를 불러오지 못했습니다. 새로고침해 주세요."), true);
    throw e;
  }
  renderIntro();
  guide.mountHelp();
  const treesReady = loadJSON(data("trees.json")).then(t => { T = t; });
  fetchWeather(REGION.center.lon, REGION.center.lat).then(w => { weather = w; renderWeatherChips(); }).catch(() => { /* 날씨 없이도 동작 */ });
  for (const b of document.querySelectorAll(".tabbar a")) b.addEventListener("click", () => window.scrollTo(0, 0));
  $("#backBtn").addEventListener("click", goBack);
  await treesReady;
  await importLegacyGuardians();
  // 시민 직접 등록 나무(register.js): 원본 대장에 없는 나무도 내 나무·지도·카드에서 똑같이 다룬다
  await reg.init({ S, P, FORM, T, state, season, el, svg, toast, dialog, befriend, go, myTree, refreshMine, backToList, selectTree, cloudOn, token, nf, kg, tint, tile });
  await setupCloud();
  await refreshMine();
  window.addEventListener("hashchange", route);
  route();
}

// ---------- 온라인(Supabase) ----------
async function setupCloud() {
  let cfg = null;
  try { cfg = await loadJSON(data("backend.json")); } catch { /* 설정 파일 없음 */ }
  // 개발 중에는 localhost에서만 ?backend=&backendkey=로 가짜 서버를 끼울 수 있다
  const params = new URLSearchParams(location.search);
  const dev = ["localhost", "127.0.0.1"].includes(location.hostname);
  if (dev && params.get("backend")) cfg = { url: params.get("backend"), key: params.get("backendkey") || "dev" };
  cloud.configure(cfg);
  state.profile = await db.getMeta("cloud-profile");
  if (cloudOn()) pushPending().catch(err => console.warn(tr("서버 동기화 실패"), err));
}
const cloudOn = () => cloud.configured() && cloud.signedIn() && Boolean(state.profile);
async function joinOnline(nickname, dong) {
  await cloud.signIn();
  const me = await cloud.api.setProfile({ nickname, dong });
  state.profile = { nickname: me?.nickname || nickname, dong: me?.dong || dong || null };
  await db.setMeta("cloud-profile", state.profile);
  await pushPending();
}
async function leaveOnline() {
  cloud.signOut();
  state.profile = null;
  await db.setMeta("cloud-profile", null);
}
// 기기에만 있는 내 나무·활동을 서버로 올린다(두 번 보내도 한 번만 남는다)
async function pushPending() {
  if (!cloudOn()) return;
  await refreshMine();
  for (const t of state.my) await cloud.api.follow({ id: t.id, name: t.name, species: t.species, dong: t.dong, since: t.since });
  // 어느 서버에 보냈는지 기억해 두어, 서버가 바뀌면 다시 보낸다
  for (const p of state.posts) {
    if (p.syncedTo === cloud.baseUrl() || !syncable(p)) continue; // 메모는 기기에만
    const t = myTree(p.treeId);
    if (!t) continue;
    await cloud.api.addActivity({ treeId: p.treeId, activity: p.activity, clientId: String(p.pid), dong: t.dong, t: p.t });
    p.syncedTo = cloud.baseUrl();
    await db.putPost(p);
  }
}
async function syncPost(post, t) {
  if (!cloudOn()) return;
  try {
    await cloud.api.addActivity({ treeId: t.id, activity: post.activity, clientId: String(post.pid), dong: t.dong, t: post.t });
    post.syncedTo = cloud.baseUrl();
    await db.putPost(post);
  } catch (err) { console.warn(tr("활동 서버 저장 실패(나중에 다시 보냄)"), err); }
}
function myDongGuess() {
  const counts = new Map();
  for (const t of state.my) if (t.dong) counts.set(t.dong, (counts.get(t.dong) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}
function joinDialog() {
  const names = [tr("보호자"), tr("나무지기"), tr("숲친구"), tr("동네지기")];
  const nick = el("input", { type: "text", name: "nickname", maxlength: "12", required: true, value: `${names[Math.floor(Math.random() * names.length)]}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`, "aria-label": tr("닉네임") });
  const dong = el("input", { type: "text", name: "dong", maxlength: "40", list: "dongList", value: myDongGuess(), placeholder: tr("내 동네 (예: 효자동3가)"), "aria-label": tr("동") });
  const list = el("datalist", { id: "dongList" }, ...PLACES.filter(p => p.kind === "dong").map(p => el("option", { value: p.name })));
  dialog(tr("온라인으로 함께하기"), el("div", { class: "dialog-body" },
    el("p", {}, tr("공동보호자와 대화하고 동네 순위에 참여해요. 서버에는 닉네임, 내 나무(관리번호·이름), 활동 종류와 시각, 동 이름만 올라가요. 사진·메모·내 위치는 올라가지 않아요.")),
    el("label", { class: "file" }, el("span", {}, tr("닉네임")), nick),
    el("label", { class: "file" }, el("span", {}, tr("내 동네 (순위 집계용, 선택)")), dong), list,
    el("p", { class: "hint" }, tr("기기마다 익명 계정이 만들어져요. 기기를 바꾸면 다른 사람으로 보여요."))), {
    confirm: tr("참여하기"),
    onConfirm: async form => {
      const n = form.nickname.value.trim();
      if (!n) return false;
      try { await joinOnline(n, form.dong.value.trim()); }
      catch (err) { toast(tr("연결 실패: {message}", { message: err.message }), true); return false; }
      toast(tr("{n}님, 온라인으로 함께해요", { n }));
      route();
    },
  });
}
function onlineCard() {
  if (!cloud.configured()) {
    return el("section", { class: "card online" }, el("div", { class: "k" }, tr("온라인 함께하기")),
      el("p", { class: "limit" }, tr("공동보호자 대화와 동네 순위는 서버 연결 뒤에 열려요. 지금은 모든 기록이 이 기기에만 저장돼요.")));
  }
  if (!cloudOn()) {
    return el("section", { class: "card online" }, el("div", { class: "k" }, tr("온라인 함께하기")),
      el("p", { class: "limit" }, tr("닉네임만 정하면 같은 나무의 공동보호자와 대화하고, 우리 동네 순위에 활동이 더해져요. 이웃 보호자들의 실천 소식도 함께 볼 수 있어요.")),
      el("div", { class: "row" }, el("button", { type: "button", class: "btn small", onclick: joinDialog }, tr("참여하기"))));
  }
  const box = el("section", { class: "card online" }, el("div", { class: "row between" }, el("div", { class: "k" }, tr("온라인 · {profile}{dong}", { profile: state.profile.nickname, dong: state.profile.dong ? " · " + state.profile.dong : "" })),
    el("button", { type: "button", class: "btn ghost small", onclick: () => dialog(tr("온라인을 끌까요?"), el("p", { class: "dialog-body" }, tr("이 기기의 기록은 남고, 서버에 올린 기록도 지워지지 않아요. 다시 참여하면 새 익명 계정이 돼요.")), { confirm: tr("끄기"), onConfirm: async () => { await leaveOnline(); route(); } }) }, tr("끄기"))),
    el("div", { id: "rankBox" }, el("p", { class: "small" }, tr("동네 순위를 불러오는 중…"))));
  loadRankings(box.querySelector("#rankBox"));
  return box;
}
async function loadRankings(target) {
  // community.sql이 서버에 있으면 현황 숫자·기간별 순위·이웃 소식(community.js), 없으면 아래 예전 30일 동네 순위
  if (await community.renderOnline(target, { state, ACT, el, nf, massText, toast }).catch(() => false)) return;
  try {
    const [rows, mine] = await Promise.all([cloud.api.rankings(10), cloud.api.myScore()]);
    const me = state.profile.dong;
    target.replaceChildren(
      mine ? el("p", { class: "small" }, tr("내 활동 {activities}건 · {points}점 · 감축 {mine}", { activities: nf(mine.activities), points: nf(mine.points), mine: massText(Number(mine.kg)) })) : null,
      el("h3", {}, tr("동네 순위 (최근 30일)")),
      rows?.length ? el("div", { class: "tablebox" }, el("table", { class: "rank" },
        el("thead", {}, el("tr", {}, el("th", {}, "#"), el("th", {}, tr("동")), el("th", { class: "r" }, tr("보호자")), el("th", { class: "r" }, tr("활동")), el("th", { class: "r" }, tr("점수")), el("th", { class: "r" }, tr("감축")))),
        el("tbody", {}, ...rows.map(r => el("tr", { class: r.dong === me ? "me" : null },
          el("td", { class: "num" }, r.rank), el("td", {}, r.dong), el("td", { class: "r num" }, nf(r.guardians)), el("td", { class: "r num" }, nf(r.activities)),
          el("td", { class: "r num" }, nf(r.points)), el("td", { class: "r num" }, massText(Number(r.kg))))))))
        : el("p", { class: "small" }, tr("아직 순위에 오른 동네가 없어요. 첫 활동을 기록하면 우리 동네가 올라가요.")));
  } catch (err) {
    target.replaceChildren(el("p", { class: "small" }, tr("순위를 불러오지 못했어요 ({message})", { message: err.message })));
  }
}

// ---------- 공통 ----------
function toast(text, bad = false) {
  const t = $("#toast");
  t.textContent = text; t.classList.toggle("bad", bad); t.hidden = false;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.hidden = true; }, 2800);
}
function show(name) {
  for (const s of document.querySelectorAll(".screen")) s.hidden = s.id !== `s-${name}`;
  document.body.classList.toggle("intro-mode", name === "intro");
  document.body.classList.toggle("map-mode", name === "map");
  for (const a of document.querySelectorAll(".tabbar a")) a.setAttribute("aria-current", a.dataset.screen === name ? "page" : "false");
  $("#topbarTitle").textContent = TITLES[name] || "";
  window.scrollTo(0, 0);
}
const setTitle = text => { $("#topbarTitle").textContent = text; };
// 뒤로 가기: 앱 안에서 온 길이 있으면 그 길로, 처음 열었으면 상위 화면으로
const TITLES = { city: tr("{city} 현황"), map: tr("지도"), sns: tr("내 나무"), profile: tr("내 프로필"), tree: tr("나무"), chat: tr("대화"), group: tr("보호자 방"), photo: tr("사진과 캐릭터"), ar: tr("AR 보기") };
const PARENT = { city: "#intro", map: "#intro", sns: "#city", profile: "#intro", tree: "#sns", chat: "#tree", group: "#tree", photo: "#tree", ar: "#photo" };
const navStack = [];
function goBack() {
  const [name, arg] = (location.hash.slice(1) || "intro").split("/");
  if (navStack.length > 1) { navStack.pop(); navStack.pop(); history.back(); return; }
  const parent = PARENT[name] || "#intro";
  go(arg && ["#tree", "#photo"].includes(parent) ? `${parent}/${arg}` : parent);
}
function route() {
  // "#near?q=효자동"처럼 물음표 뒤는 화면 이름에서 뗀다
  const [name, arg] = (location.hash.slice(1).split("?")[0] || "intro").split("/");
  const id = arg ? decodeURIComponent(arg) : null;
  const here = location.hash || "#intro";
  if (navStack[navStack.length - 1] !== here) navStack.push(here);
  if (name === "city") renderCity();
  else if (name === "map" || name === "near") renderMap();
  else if (name === "sns") renderSNS();
  else if (name === "profile") renderProfile();
  else if (name === "tree" && id) renderTree(id);
  else if (name === "chat" && id) renderChat(id);
  else if (name === "group" && id) renderGroup(id);
  else if (name === "photo" && id) renderPhoto(id);
  else if (name === "ar" && id) renderAR(id);
  else { renderIntro(); show("intro"); return; }
  if (name !== "group") { clearInterval(pollTimer); pollTimer = null; }
  if (name !== "ar") stopCamera();
  show(name === "near" ? "map" : name);
}
const go = hash => { location.hash = hash; };
// 산림청 외 보충 자료(OSM)는 도로 정보·흉고가 없다
const NO_ROAD = "도로 정보 없음";
const srcOf = i => (T.srcs && T.src ? T.srcs[T.src[i]] : "forest");
function treeRecord(i) {
  const species = T.species[T.sp[i]], info = S.species_info[species];
  const annual = T.seq[1][i] ?? T.point_seq[i] ?? 0;
  return { i, id: T.id[i], src: srcOf(i), species, info, road: T.rd[i] != null ? T.roads[T.rd[i]] : NO_ROAD, dong: T.dong?.[i] != null ? T.dongs[T.dong[i]] : null,
    section: T.sec?.[i] != null ? T.sections[T.sec[i]] : null, dongEdge: Boolean(T.dong_edge?.[i]), grade: T.grades[T.grade[i]], dbh: T.dbh[i], block: Boolean(T.block[i]),
    seq: T.seq.map(a => a[i]), annualKg: annual, lon: T.lon[i], lat: T.lat[i], heightM: T.dbh[i] ? estimateForm(T.dbh[i], info, FORM).h : null };
}
const timeAgo = iso => {
  const d = (Date.now() - new Date(iso)) / 60000;
  if (d < 1) return tr("방금"); if (d < 60) return tr("{d}분 전", { d: Math.floor(d) }); if (d < 1440) return tr("{d}시간 전", { d: Math.floor(d / 60) });
  if (d < 1440 * 7) return tr("{d}일 전", { d: Math.floor(d / 1440) });
  return iso.slice(0, 10);
};
const dayKey = date => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
function levelOf(points) {
  let lv = ACT.levels[0];
  for (const l of ACT.levels) if (points >= l.min) lv = l;
  const next = ACT.levels.find(l => l.min > points);
  return { name: tr(lv.name), next: next ? next.min - points : null };
}
const MOOD_KO = { happy: tr("기분 좋아요"), thirsty: tr("목이 말라요"), hot: tr("더워요"), cold: tr("추워요"), sleepy: tr("겨울잠 중"), proud: tr("뿌듯해요"), sad: tr("오랜만이에요") };
const SEASON_KO = { spring: tr("봄"), summer: tr("여름"), autumn: tr("가을"), winter: tr("겨울") };
const PLACE_KIND = { gu: tr("구"), dong: tr("행정동"), jibun: tr("법정동"), road: tr("도로"), poi: tr("장소"), apt: tr("아파트"), addr: tr("주소") };
// 잘리지 않은 캐릭터 전신 그림
function figure(rec, { size = 140, mood = "happy", caption = null } = {}) {
  const f = el("figure", { class: "tree-fig sway" }, svg(treeSVG({ species: rec.species, info: rec.info, dbh: rec.dbh || 15, form: FORM, season, style: "character", mood, seed: hashSeed(rec.id), size, label: rec.name || rec.species })));
  if (caption !== null) f.append(el("figcaption", {}, caption));
  return f;
}
function avatar(rec, { size = 56, mood = "happy", style = "character" } = {}) {
  const a = el("span", { class: "avatar", style: `--size:${size}px` });
  a.append(svg(treeSVG({ species: rec.species, info: rec.info, dbh: rec.dbh || 15, form: FORM, season, style, mood, seed: hashSeed(rec.id), size: size * 1.5, label: rec.name || rec.species })));
  return a;
}
function weatherChip() {
  if (!weather) return el("span", { class: "chip weather", "data-weather": "" }, tr("날씨 불러오는 중"));
  const w = weatherLabel(weather.current.code);
  return el("span", { class: "chip weather", "data-weather": "" }, tr("{icon} {city} {text} {temp}℃", { icon: w.icon, text: w.text, temp: Math.round(weather.current.temp) }));
}
function renderWeatherChips() { for (const c of document.querySelectorAll("[data-weather]")) c.replaceWith(weatherChip()); }
function treeMood(rec, posts) {
  const lastCare = posts.find(p => p.kind === "care");
  const lastCareDays = lastCare ? (Date.now() - new Date(lastCare.t)) / DAY : null;
  return moodFor({ season, weather: weather?.flags, lastCareDays });
}

// ---------- 내 나무 상태 ----------
async function refreshMine() {
  const rows = await db.allTrees();
  state.my = rows.map(r => { const i = T.id.indexOf(r.id); const base = i < 0 ? reg.record(r.id) : treeRecord(i); return base ? { ...base, ...r } : null; }).filter(Boolean)
    .sort((a, b) => (a.since < b.since ? 1 : -1));
  state.posts = await db.allPosts();
}
const myTree = id => state.my.find(t => t.id === id);
const postsOf = id => state.posts.filter(p => p.treeId === id);
const practiceKg = posts => posts.reduce((a, p) => a + (p.kg || 0), 0);
// 돌봄 뒤 care_effect_days 동안의 일일 흡수량 합
function protectedKg(rec, posts) {
  const days = new Set();
  const span = ACT.protection?.care_effect_days ?? 7;
  const today = new Date();
  for (const p of posts) {
    if (p.kind !== "care") continue;
    const d = new Date(p.t);
    for (let k = 0; k < span; k++) {
      const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + k);
      if (x <= today) days.add(dayKey(x));
    }
  }
  let sum = 0;
  for (const key of days) { const [y, m, d] = key.split("-").map(Number); sum += dailyUptake(rec.annualKg, new Date(y, m - 1, d), P); }
  return sum;
}
async function importLegacyGuardians() {
  if (await db.getMeta("imported-legacy")) return;
  try {
    const ids = JSON.parse(localStorage.getItem("wg-guardian") || "[]");
    for (const id of ids) {
      const i = T.id.indexOf(id);
      if (i < 0 || await db.getTree(id)) continue;
      const rec = treeRecord(i);
      await db.putTree({ id, name: NICKNAMES[archetype(rec.species, rec.info)][0], since: new Date().toISOString(), points: 0 });
    }
  } catch { /* 옛 기록 없음 */ }
  await db.setMeta("imported-legacy", true);
}

// ---------- 1. 인트로(디자인 후보 E) ----------
const LOGO_SVG = `<svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="11" r="9" fill="currentColor"/><rect x="11.5" y="16" width="3" height="8" rx="1.5" fill="#15201A"/></svg>`;
const PIN_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>`;
const SEARCH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>`;
const LOCATE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="8"/></svg>`;
const CHEV_SVG = `<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>`;
const BACK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>`;
const INFO_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>`;
const NAV_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l18-8-8 18-2-8z"/></svg>`;
const CAM_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h3l2-2h6l2 2h3v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg>`;
const INTRO_SPECIES = REGION.species.intro;

function renderIntro() {
  const box = $("#s-intro");
  if (box.dataset.ready) return;
  box.dataset.ready = "1";
  const picks = INTRO_SPECIES.map(n => S.species.find(s => s.species === n)).filter(Boolean);
  const maxCount = Math.max(...picks.map(s => s.count));
  const skyline = el("div", { class: "skyline sway", "aria-hidden": "true" }, ...picks.map((s, k) => {
    const weight = 0.55 + Math.sqrt(s.count / maxCount);
    const node = svg(treeSVG({ species: s.species, info: S.species_info[s.species], dbh: s.median_dbh, form: FORM, season, style: "character", mood: k === 2 ? "proud" : "happy", seed: hashSeed(s.species), size: 160 }));
    return el("figure", { class: "skyline-item", style: `--delay:${(k * 0.7) % 4}s;--grow:${weight.toFixed(2)}` }, node);
  }));
  const ground = el("div", { class: "intro-ground" }, ...picks.map(s => el("span", {}, el("b", {}, tr(s.species)), nf(s.count))));
  const total = S.quality.on_map, seq = S.totals.seq_t;
  box.replaceChildren(
    el("div", { class: "intro-sky" }),
    el("div", { class: "intro-inner" },
      el("div", { class: "intro-top" }, el("span", { class: "intro-brand", "aria-hidden": "true" }, svg(LOGO_SVG)), el("span", { class: "intro-pill" }, tr("{city} 가로수 {total}그루 · 연 {seq}t CO₂", { total: nf(total), seq: nf(seq[1]) }))),
      el("h1", { class: "intro-title" }, tr("우리동네 가로수")),
      el("p", { class: "intro-lede" }, guide.SERVICE_LINE),
      guide.introSteps(),
      el("div", { class: "intro-spacer" }),
      skyline, ground,
      el("div", { class: "intro-panel" },
        el("a", { class: "btn big", href: "#map?loc=1" }, svg(PIN_SVG), tr("시작하기 · 내 주변 나무 찾기")),
        el("a", { class: "btn big ghost", href: state.my.length ? "#sns" : "#city" }, state.my.length ? tr("내 나무 {my}그루 보기", { my: state.my.length }) : tr("{city} 현황 보기")),
        el("p", { class: "intro-foot" }, tr("탄소 수치는 공공데이터로 추정한 값(검증 전)이에요 · "), el("a", { href: "map.html" }, tr("연구용 전체 지도"))))));
}

// ---------- 2. 전주 현황 ----------
function renderCity() {
  const osmCount = S.sources?.find(x => x.key === "osm")?.count || 0;
  const box = $("#s-city");
  clearInterval(tickTimer);
  const annualKg = S.totals.seq_t[1] * 1000, lo = S.totals.seq_t[0], hi = S.totals.seq_t[2];
  const today = new Date();
  const todayKg = dailyUptake(annualKg, today, P);
  const yearKg = cumulativeThisYear(annualKg, today, P);
  const win = seasonWindow(P), doy = dayOfYear(today);
  const inSeason = doy >= win.start && doy <= win.end;
  const fmt = v => (v >= 1000 ? `${nf(v / 1000, 2)} t` : `${nf(v, 0)} kg`);
  const liveSub = el("span", {});
  const tick = () => {
    const now = new Date();
    const frac = Math.min(1, Math.max(0, (now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600 - 6) / 13)); // 06–19시 낮 동안 고르게
    liveSub.textContent = inSeason ? tr("지금까지 약 {frac} (낮 06–19시 가정, 추정)", { frac: fmt(todayKg * frac) }) : tr("잎이 없는 철이라 0으로 봐요(추정)");
  };
  tick();
  tickTimer = setInterval(tick, 1000);
  // 한 해 그래프
  const prof = yearProfile(annualKg, today.getFullYear(), P);
  const W = 600, H = 120, max = Math.max(...prof);
  const path = prof.map((v, k) => `${k === 0 ? "M" : "L"}${(k / 364 * W).toFixed(1)} ${(H - 8 - v / max * (H - 24)).toFixed(1)}`).join(" ");
  const x = (doy - 1) / 364 * W;
  const months = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const spark = svg(`<svg viewBox="0 0 ${W} ${H + 18}" class="spark" role="img" aria-label="${tr("한 해 동안의 일일 흡수량 곡선과 오늘 위치")}">
    <rect x="${((win.start - 1) / 364 * W).toFixed(1)}" y="8" width="${(win.length / 364 * W).toFixed(1)}" height="${H - 16}" fill="var(--accent-soft)" rx="6"/>
    <path d="${path} L${W} ${H - 8} L0 ${H - 8} Z" fill="var(--accent)" opacity="0.18"/>
    <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/>
    <line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="4" y2="${H - 8}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="4 3"/>
    <text x="${x.toFixed(1)}" y="${H + 12}" font-size="11" text-anchor="middle" fill="var(--ink)">${tr("오늘")}</text>
    ${months.map(m => `<text x="${((new Date(today.getFullYear(), m - 1, 15) - new Date(today.getFullYear(), 0, 1)) / DAY / 364 * W).toFixed(1)}" y="${H + 12}" font-size="10" text-anchor="middle" fill="var(--muted)">${m === Math.round(doy / 30.4 + 0.5) ? "" : tr("{m}월", { m })}</text>`).join("")}
  </svg>`);
  const speciesRow = el("div", { class: "species-row" }, ...S.species.slice(0, 12).map(s => {
    const info = S.species_info[s.species];
    const dayKg = dailyUptake(s.total_seq_t[1] * 1000, today, P);
    return el("div", { class: "sp-card" }, svg(treeSVG({ species: s.species, info, dbh: s.median_dbh, form: FORM, season, style: "character", seed: hashSeed(s.species), size: 84 })),
      el("b", {}, tr(s.species)), el("span", { class: "num" }, tr("{count}그루", { count: nf(s.count) })), el("span", { class: "sub num" }, tr("오늘 {dayKg}", { dayKg: dayKg >= 1000 ? nf(dayKg / 1000, 2) + "t" : nf(dayKg) + "kg" })));
  }));
  box.replaceChildren(el("div", { class: "page-inner" },
    el("header", { class: "screen-head" }, el("div", {}, el("p", { class: "eyebrow" }, tr("{city} 현황")), el("h1", {}, tr("{city} 가로수가 흡수하는 CO₂"))), weatherChip()),
    // 과업 '전주 가로수 전체의 연간 탄소 흡수량 찾기'가 가장 어려웠다: 맨 위에 큰 타일로, 오늘 흡수량과 따로
    el("section", { class: "annual-hero", "aria-label": tr("{city} 가로수 전체 연간 탄소 흡수량") },
      el("div", { class: "k" }, tr("{city} 가로수 전체 · 연간 탄소 흡수량"), el("span", { class: "est" }, tr("추정"))),
      el("div", { class: "v num" }, nf(S.totals.seq_t[1]), el("small", {}, tr("t CO₂/년"))),
      el("div", { class: "sub" }, tr("가로수 {on_map}그루가 한 해 동안 · 80% 범위 {lo}–{hi} t", { on_map: nf(S.quality.on_map), lo: nf(lo), hi: nf(hi) }))),
    el("div", { class: "kpis tight" },
      kpi(tr("오늘 하루 흡수"), ...fmt(todayKg).split(" "), liveSub),
      kpi(tr("올해 누적 흡수"), nf(yearKg / 1000, 0), "t", tr("1월 1일부터 오늘까지(추정)")),
      kpi(tr("가로수"), nf(S.quality.on_map), tr("그루"), tr("{edition}, {city} 경계 안{osmCount}", { osmCount: osmCount ? tr(" · 지도엔 OSM 나무 {osmCount}그루(흉고 미상) 더", { osmCount: nf(osmCount) }) : "" })),
      kpi(tr("CO₂ 저장량"), nf(S.totals.storage_t[1]), "t", tr("줄기·가지·뿌리에 쌓인 양"))),
    el("section", { class: "card" }, el("div", { class: "k" }, tr("하루 흡수량은 계절을 따라 변해요")), spark,
      el("p", { class: "limit" }, tr("연간 흡수량을 서리 없는 {win}일(4월 {start}일쯤부터 10월 말)에 나눠 배분한 가정값입니다. 한여름에 가장 많고 겨울에는 0입니다.", { win: win.length, start: win.start - 90 }))),
    el("h2", {}, tr("수종별 캐릭터")), el("p", { class: "small" }, tr("{city} 가로수의 수종을 캐릭터로 요약했어요. 크기는 수종의 흉고 중앙값을 따릅니다.")),
    speciesRow,
    el("div", { class: "cta" }, el("a", { class: "btn big", href: "#map" }, tr("우리동네 가로수와 친구 맺기 →"))),
    el("p", { class: "notice" }, el("b", {}, tr("계수 검증 전 · 방법 시연용 ")), tr("탄소 수치는 일부 가정값으로 계산한 추정 범위입니다. "), el("a", { href: "report/jeonju.html" }, tr("데이터 보고서"))),
    S.sources ? el("p", { class: "small" }, tr("출처: "), ...S.sources.filter(x => x.count).flatMap((x, k) => [k ? " · " : "", el("a", { href: x.url, target: "_blank", rel: "noopener" }, tr(x.label)), tr(" ({license}, {count}그루)", { license: tr(x.license), count: nf(x.count) })])) : null));
}
function kpi(label, value, unit, sub) {
  return el("div", { class: "kpi" }, el("div", { class: "label" }, label), el("div", { class: "value num" }, value, unit ? el("small", {}, unit) : null), el("div", { class: "sub" }, sub));
}

// ---------- 3. 지도 먼저(디자인 후보 D) ----------
// 목록·시트의 아바타 배경: 상징색을 옅게
const tint = sp => `color-mix(in srgb, ${signatureColor(sp, S.species_info[sp])} 16%, var(--surface))`;
const tile = (k, v, unit) => el("div", { class: "tile" }, el("div", { class: "k" }, k), el("div", { class: "v" }, v, el("small", {}, unit)));
function setMapStatus(text) { const s = $("#mapStatus"); if (!s) return; s.textContent = text || ""; s.hidden = !text; }

function renderMap() {
  const box = $("#s-map");
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  if (!box.dataset.ready) {
    box.dataset.ready = "1";
    const input = el("input", { id: "addr", type: "search", placeholder: tr("동·건물·도로·주소로 찾기"), autocomplete: "off", enterkeyhint: "search", "aria-label": tr("동네 주소") });
    const radiusChip = el("button", { type: "button", class: "radius-chip", title: tr("반경 바꾸기 (200·300·500m)"), onclick: () => {
      const steps = [200, 300, 500], back = areaAt(state.near.center);
      // 동네 전체 → 반경 200 → 300 → 500 → 다시 동네 전체(동 가운데를 기준으로 볼 때만)
      if (back && !state.near.area && state.near.radius === steps[steps.length - 1]) { state.near.radius = steps[0]; return showAreaView(back); }
      if (state.near.area) return toRadius();
      state.near.radius = steps[(steps.indexOf(state.near.radius) + 1) % steps.length];
      radiusChip.textContent = `${state.near.radius}m`;
      if (state.near.center) runNear();
    } }, `${state.near.radius}m`);
    const form = el("form", { onsubmit: async e => { e.preventDefault(); input.blur(); await findByText(input.value); } },
      el("label", { class: "bar" }, svg(SEARCH_SVG), el("span", { class: "sr-only" }, tr("동·건물·도로·주소로 찾기")), input, radiusChip));
    state.near.search = createSearchBox({ input, form, places: () => PLACES, onChoose: choosePlace, onSubmit: findByText });
    const locateBtn = el("button", { type: "button", class: "sq-btn", "aria-label": tr("내 위치로"), onclick: findByGPS }, svg(LOCATE_SVG));
    state.near.ui = { form, locateBtn };
    box.replaceChildren(
      el("div", { class: "bigmap", id: "bigMap", role: "region", "aria-label": tr("가로수 지도") }),
      el("div", { class: "map-top" }, el("div", { class: "map-search", id: "mapSearch" }, form, locateBtn), el("div", { class: "legend-chips", id: "legend" })),
      el("div", { class: "map-status", id: "mapStatus", hidden: true }),
      el("div", { class: "sheet-d empty", id: "mapSheet" }, el("span", { class: "handle" }), el("div", { class: "head" }, el("h2", {}, tr("어디의 가로수를 볼까요?"))),
        el("p", { class: "caption" }, tr("검색창에 동·도로·주소를 넣거나 ⌖ 를 눌러 내 위치 주변을 보세요.")),
        el("button", { type: "button", class: "btn big", onclick: findByGPS }, svg(LOCATE_SVG), tr("내 주변 나무 보기"))));
    initSheet($("#mapSheet"));
    initFriends({ state, T, S, FORM, season, selectTree, runNear, backToList, toast });
    reg.mountMapUI(box);
    guide.mountMapHelp(box);
    ensureBigMap();
    const q = params.get("q");
    if (params.get("tree") && focusFriend(params.get("tree"))) { /* #map?tree=<id>: 그 나무를 가운데 두고 카드 */ }
    else if (q) { input.value = q; findByText(q); }
    else if (params.get("loc")) locateWithGuide();
    else if (state.near.center) runNear();
    else if (state.my.length) { const t = state.my[0]; choosePlace({ kind: "tree", name: t.name, lon: t.lon, lat: t.lat, label: tr("{name} 주변", { name: t.name }) }); }
    else mapGuideFirst();
    return;
  }
  syncFriends();
  const q = params.get("q");
  if (params.get("tree")) requestAnimationFrame(() => { state.near.map?.resize(); focusFriend(params.get("tree")); });
  else if (q) { $("#addr").value = q; findByText(q); }
  else if (params.get("loc")) locateWithGuide();
  // 다른 화면에서 친구를 맺고 돌아오면 열려 있던 카드를 지금 상태로 다시 그린다
  else if (state.near.picked !== null && state.near.picked !== undefined) selectTree(state.near.picked);
  requestAnimationFrame(() => state.near.map?.resize());
}
// 처음 쓰는 사람(내 나무 없음)에게는 지도 안내를 먼저 띄우고, 위치 찾기는 안내의 버튼으로 한다
const mapGuideFirst = () => guide.mapGuide({ hasTrees: state.my.length > 0, located: Boolean(state.near.center), onLocate: findByGPS, onSearch: () => $("#addr")?.focus() });
function locateWithGuide() { if (!mapGuideFirst()) findByGPS(); }
async function ensureBigMap() {
  if (state.near.map || state.near.mapLoading) return state.near.map;
  state.near.mapLoading = true;
  try {
    const c = state.near.center || REGION.center;
    const mm = await createMiniMap($("#bigMap"), { center: [c.lon, c.lat], zoom: state.near.center ? 17 : 13, token, zoomControl: false, onSelect: i => selectTree(Number(i)) });
    state.near.map = mm;
    attachFriendsMap(mm);
    reg.attachMap(mm);
    community.attachMap(mm, { T, state, selectTree, cloudOn, el });
    if (state.near.area) paintArea(mm, state.near.area, T, state.near.area.ctx);
    else if (state.near.results.length) paintResults();
    return mm;
  } catch (err) { setMapStatus(tr("지도를 불러오지 못했어요 ({message})", { message: err.message })); return null; }
  finally { state.near.mapLoading = false; }
}
// Enter·검색: 확실하면 바로 그곳으로, 아니면 후보 목록을 보여 주고 고르게 한다
async function findByText(q) {
  q = (q || "").trim();
  if (!q) return;
  setMapStatus(tr("찾는 중…"));
  const res = await resolveQuery(PLACES, q);
  setMapStatus("");
  if (res.pick) return choosePlace(res.pick);
  if (res.candidates.length) {
    if ($("#addr")) $("#addr").value = q;
    return state.near.search?.showCandidates(res.candidates, q, res.external ? tr("어느 곳인가요? 골라 주세요") : tr("여러 곳이 있어요. 골라 주세요"));
  }
  toast(tr("찾지 못했어요. 동·건물 이름이나 도로 이름으로 다시 넣어 보세요."), true);
}
// 장소 선택은 모두 여기를 거친다(자동완성·후보 목록·주소 검색·내 위치·내 나무). place = {kind, name, lon, lat, dongName?, label?}
// 행정동·법정동이고 경계가 있으면 동네 전체 보기(area.js), 아니면 그 점 주변 반경 보기
async function choosePlace(place) {
  state.near.place = place;
  state.near.search?.close();
  const view = place.kind === "dong" || place.kind === "jibun" ? await openArea(place, T).catch(() => null) : null;
  if (view) return showAreaView(view);
  state.near.center = { lon: place.lon, lat: place.lat };
  state.near.label = place.label || (place.kind === "gu" ? place.name : `${place.name}(${kindLabel(place)})`);
  return runNear();
}
function showAreaView(view) {
  Object.assign(state.near, { area: view, center: view.center, label: view.name, results: [], picked: null });
  setMapStatus("");
  backToList(false);
  const chip = $(".radius-chip"); if (chip) chip.textContent = tr("동 전체");
  showArea(state.near.map, view, T, { S, FORM, season, token, myTree, onSelect: selectTree, onRadius: toRadius, radius: () => state.near.radius });
}
const toRadius = () => { state.near.label = tr("{name} 가운데", { name: state.near.area.name }); runNear(); };
async function findByGPS() {
  setMapStatus(tr("내 위치를 찾는 중…"));
  try {
    const pos = await locate();
    if (!insideRegion(pos.lon, pos.lat)) { setMapStatus(""); toast(tr("지금 위치가 {city} 밖이에요. 주소로 찾아 주세요."), true); $("#addr")?.focus(); return; }
    choosePlace({ kind: "gps", name: tr("내 위치"), lon: pos.lon, lat: pos.lat, acc: pos.acc, label: tr("내 위치(±{acc}m)", { acc: Math.round(pos.acc) }) });
  } catch (e) { setMapStatus(""); toast(e.message, true); $("#addr")?.focus(); }
}
const NEAR_MIN = 3, NEAR_FALLBACK = 10;
function runNear() {
  const { center, radius } = state.near;
  if (state.near.area) { state.near.area = null; clearArea(state.near.map); const chip = $(".radius-chip"); if (chip) chip.textContent = `${radius}m`; }
  state.near.results = nearestTrees(T, center.lon, center.lat, { radius, limit: 40 });
  // 반경 안에 거의 없으면(캠퍼스 안 등) 반경과 상관없이 가장 가까운 나무를 보여 준다
  state.near.inRadius = state.near.results.length;
  state.near.outside = state.near.inRadius < NEAR_MIN;
  if (state.near.outside) state.near.results = nearestAny(T, center.lon, center.lat, NEAR_FALLBACK);
  state.near.picked = null;
  setMapStatus("");
  backToList(false);
  paintResults();
  renderSheetList();
}
function paintResults() {
  const mm = state.near.map;
  if (!mm) return;
  const { center, radius, results } = state.near;
  mm.setCenter(center, radius);
  mm.setTrees(results.map(({ i }) => { const sp = T.species[T.sp[i]]; return { i, lon: T.lon[i], lat: T.lat[i], label: tr(sp), color: signatureColor(sp, S.species_info[sp]), cone: isConifer(sp, S.species_info[sp]) }; }));
  mm.setSelected(null);
  const h = $("#bigMap")?.clientHeight || 600;
  mm.fit([center, ...results.map(({ i }) => ({ lon: T.lon[i], lat: T.lat[i] }))], { top: 130, bottom: Math.round(h * 0.5), left: 36, right: 36 });
  const counts = new Map();
  for (const { i } of results) { const sp = T.species[T.sp[i]]; counts.set(sp, (counts.get(sp) || 0) + 1); }
  $("#legend")?.replaceChildren(...[...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([sp, n]) => el("span", {}, el("i", { class: isConifer(sp, S.species_info[sp]) ? "cone" : null, style: `background:${signatureColor(sp, S.species_info[sp])}` }), `${tr(sp)} ${n}`)));
}
function renderSheetList() {
  const sheet = $("#mapSheet");
  const res = state.near.results;
  const mine = new Set(state.my.map(t => t.id));
  sheet.classList.toggle("empty", !res.length);
  if (!res.length) {
    sheet.replaceChildren(el("span", { class: "handle" }), el("div", { class: "head" }, el("h2", {}, tr("반경 안에 가로수가 없어요"))),
      el("p", { class: "caption" }, tr("{label} · 반경을 {radius}m에서 넓히거나 다른 곳을 찾아 보세요.", { label: state.near.label, radius: state.near.radius })));
    reg.decorateList(sheet);
    return;
  }
  const outside = state.near.outside;
  sheet.replaceChildren(el("span", { class: "handle" }),
    el("div", { class: "head" }, el("h2", {}, outside ? tr("반경 밖 가장 가까운 가로수 {res}그루", { res: nf(res.length) }) : tr("근처 가로수 {res}그루", { res: nf(res.length) })), el("span", { class: "sub" }, tr("가까운 순"))),
    ...(outside ? [el("p", { class: "outside-note" }, tr("{radius}m 안에 가로수가 {inRadius} 반경 밖에서 가장 가까운 가로수를 보여 드려요.", { radius: state.near.radius, inRadius: state.near.inRadius ? tr("{inRadius}그루뿐이라", { inRadius: nf(state.near.inRadius) }) : tr("없어서") }))] : []),
    el("p", { class: "caption" }, `${state.near.label} · ${outside ? tr("가장 가까운 순") : tr("반경 {radius}m", { radius: state.near.radius })}${res.length === 40 ? tr(" · 가까운 40그루만") : ""}`),
    el("div", { class: "tree-rows" }, ...res.map(({ i, d }) => {
      const r = treeRecord(i), my = mine.has(r.id) ? myTree(r.id) : null;
      return el("button", { type: "button", class: "row-tree", "data-i": i, "aria-pressed": "false", onclick: () => selectTree(i) },
        el("span", { class: "av", style: `background:${tint(r.species)}` }, svg(treeSVG({ species: r.species, info: r.info, dbh: r.dbh || 15, form: FORM, season, style: "character", seed: hashSeed(r.id), size: 66, label: r.species }))),
        el("span", { class: "txt" }, el("b", {}, my ? `${my.name} · ${tr(r.species)}` : r.species), el("span", {}, `${r.road !== NO_ROAD ? r.road : tr("OSM 나무{dong}", { dong: r.dong ? " · " + r.dong : "" })}${r.dbh ? tr(" · 지름 {dbh}cm", { dbh: nf(r.dbh) }) : tr(" · 흉고 미상")}${my ? tr(" · 내 나무") : ""}`)),
        el("span", { class: "dist" }, `${Math.round(d)}m`), svg(CHEV_SVG));
    })),
    el("p", { class: "caption" }, tr("지도의 점을 눌러도 돼요")));
  reg.decorateList(sheet);
  sheet.scrollTop = 0;
}
function backToList(rerender = true) {
  const was = state.near.picked;
  state.near.picked = null;
  state.near.map?.setSelected(null);
  const ui = state.near.ui;
  if (ui) $("#mapSearch")?.replaceChildren(ui.form, ui.locateBtn);
  if (rerender && state.near.area) { state.near.area.render(was); state.near.area.fit(); }
  else if (rerender) renderSheetList();
}
// 나무 선택(디자인 후보 D 시트): 지도에 강조 + 아래 시트에 카드
function selectTree(i) {
  if (reg.active()) return; // 나무 등록 중에는 지도 누르기가 위치 고르기
  const r = treeRecord(i);
  const mine = myTree(r.id);
  state.near.picked = i;
  const inResults = state.near.results.some(x => x.i === i);
  const inArea = !!state.near.area && state.near.area.idx.includes(i);
  const d = state.near.center && !state.near.area && inResults && !(state.near.center.lon === r.lon && state.near.center.lat === r.lat) ? distanceM(state.near.center.lon, state.near.center.lat, r.lon, r.lat) : null;
  const color = signatureColor(r.species, r.info);
  state.near.map?.setSelected({ lon: r.lon, lat: r.lat, label: d !== null ? tr("여기서 {d}m", { d: Math.round(d) }) : (mine?.name || tr(r.species)), color }, "sheet");
  $("#mapSearch")?.replaceChildren(el("button", { type: "button", class: "sq-btn ink", "aria-label": tr("목록으로"), onclick: () => backToList() }, svg(BACK_SVG)),
    el("span", { class: "map-pill" }, inArea ? tr("{name} 전체 {idx}그루", { name: state.near.area.name, idx: nf(state.near.area.idx.length) }) : inResults ? tr("{label} · {m} {results}그루", { label: state.near.label, m: state.near.outside ? tr("가장 가까운") : tr("{radius}m 안", { radius: state.near.radius }), results: nf(state.near.results.length) }) : tr("지도에서 고른 나무")));
  for (const b of document.querySelectorAll(".row-tree")) b.setAttribute("aria-pressed", String(Number(b.dataset.i) === i));
  const sheet = $("#mapSheet");
  sheet.classList.remove("empty");
  const seq = r.seq[1] !== null ? `${kg(r.seq[0])}~${kg(r.seq[2])}` : r.dbh ? "-" : tr("미상");
  const photoOr3d = mine
    ? el("a", { class: "sq-btn", "aria-label": tr("실제 사진과 캐릭터"), href: `#photo/${encodeURIComponent(r.id)}` }, svg(CAM_SVG))
    : view3dIconButton(r);
  sheet.replaceChildren(el("span", { class: "handle" }),
    el("div", { class: "detail-head" },
      el("span", { class: "av", style: `background:${tint(r.species)}` }, svg(treeSVG({ species: r.species, info: r.info, dbh: r.dbh || 15, form: FORM, season, style: "character", mood: mine ? treeMood(mine, postsOf(r.id)) : "happy", seed: hashSeed(r.id), size: 96, label: r.species }))),
      el("div", { style: "flex:1 1 auto;min-width:0" }, el("div", { class: "name" }, mine ? mine.name : tr(r.species)),
        el("div", { class: "meta2" }, `${mine ? tr(r.species) + " · " : ""}${r.road}${r.dong ? " · " + r.dong : ""} · ${r.src === "osm" ? tr("OSM 나무") : tr("관리번호 ") + r.id}`)),
      d !== null ? el("span", { class: "dist" }, `${Math.round(d)}m`) : null),
    el("div", { class: "tiles" }, tile(tr("줄기 지름"), r.dbh ? nf(r.dbh) : tr("미상"), r.dbh ? "cm" : ""), tile(tr("높이(추정)"), r.heightM ? tr("약 {heightM}", { heightM: nf(r.heightM) }) : tr("미상"), r.heightM ? "m" : ""), tile(tr("한 해 CO₂"), seq, r.seq[1] !== null || r.dbh ? "kg" : "")),
    el("div", { class: "note-box" }, svg(INFO_SVG), el("span", {}, tr("현장에서 같은 나무인지 보려면 줄기의 관리번호 표찰과 도로 이름을 함께 확인하세요. 수치는 공공데이터로 추정한 값(검증 전)이에요."))),
    el("div", { class: "action-row" },
      mine ? el("a", { class: "btn big", href: `#tree/${encodeURIComponent(r.id)}` }, tr("내 나무 보기")) : el("button", { type: "button", class: "btn big", onclick: () => befriend(r) }, tr("친구 맺기 · 보호자 되기")),
      navButton(r, mine?.name),
      photoOr3d),
    el("details", {}, el("summary", {}, tr("자세한 식별 정보 · 지도 주소 · 다른 지도")), identRows(r), mapLinks(r, mine?.name)));
  sheet.scrollTop = 0;
  community.decorateCard(sheet, r.id); // 다른 보호자가 돌보는 나무면 '보호자 n명 · 최근 활동' 한 줄
}
function view3dIconButton(r) {
  if (!r.dbh) return null; // 흉고 미상이면 크기를 정할 수 없어 3D 모형을 만들지 않는다
  const btn = el("button", { type: "button", class: "sq-btn", "aria-label": tr("3D 모형 · AR") }, svg(CAM_SVG));
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const { openTreeViewer } = await import("./tree3d.js");
      const { jenkins_group, alt_group, growth_class, mature_height_class } = r.info;
      openTreeViewer({ tree: { id: r.id, species: r.species, info: r.info, model: { jenkins_group, alt_group, growth_class, mature_height_class, dbh: r.dbh, block: r.block } }, P, form: FORM, token });
    } catch (e) { console.error(e); toast(tr("3D를 열지 못했어요. 네트워크를 확인해 주세요."), true); }
    finally { btn.disabled = false; }
  });
  return btn;
}

// 실물 확인용 식별 정보
function identRows(r, extra = []) {
  // 지도 위치의 실제 주소는 OSM에서 한 번 받아 채운다(좌표 기준이라 원본 구간 글자보다 정확)
  const addr = el("dd", { class: "addr" }, tr("지도에서 주소 확인 중…"));
  const lookup = () => reverseGeocode(r.lon, r.lat).then(a => {
    if (!a?.text) {
      addr.replaceChildren(el("span", { class: "sub" }, tr("지도 주소를 받지 못했어요(인터넷 연결 확인) ")),
        el("button", { type: "button", class: "btn ghost small", onclick: () => { addr.textContent = tr("다시 확인 중…"); lookup(); } }, tr("다시 확인")));
      return;
    }
    addr.replaceChildren(el("span", {}, a.text, el("small", { class: "sub" }, tr(" · OpenStreetMap 기준"))));
    if (a.road && r.road !== NO_ROAD && !r.road.includes(a.road) && !a.road.includes(r.road)) {
      addr.append(el("div", { class: "sub warn" }, tr("원본 도로명({road})과 지도 도로명({road2})이 달라요. 교차로 근처이거나 원본 오류일 수 있어요.", { road: r.road, road2: a.road })));
    }
  });
  lookup();
  return el("dl", { class: "meta ident" },
    r.src === "osm"
      ? [el("dt", {}, tr("출처")), el("dd", {}, tr("OpenStreetMap 나무 점(ODbL, © OpenStreetMap contributors). 관리번호·도로·흉고가 없어 탄소는 계산하지 않아요."))]
      : [el("dt", {}, tr("관리번호")), el("dd", { class: "num" }, tr("{id} ({agency} 시군구별 번호)", { id: r.id }))],
    el("dt", {}, tr("지도 주소")), addr,
    r.dong ? el("dt", {}, tr("행정동")) : null, r.dong ? el("dd", {}, tr("{dong} (좌표 기준)", { dong: r.dong }), r.dongEdge ? el("div", { class: "sub" }, tr("동 경계에서 30m 안이라 이웃 동으로 잡힐 수 있어요.")) : null) : null,
    el("dt", {}, tr("좌표")), el("dd", { class: "num" }, `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}`),
    r.road !== NO_ROAD ? [el("dt", {}, tr("원본 도로")), el("dd", {}, r.road)] : null,
    r.section ? el("dt", {}, tr("원본 구간")) : null, r.section ? el("dd", {}, r.section, el("div", { class: "sub" }, tr("{agency} 자료의 도로구간 시점 → 종점. 나무가 그 사이 어디든 있을 수 있어요."))) : null,
    el("dt", {}, tr("흉고직경")), el("dd", {}, r.dbh ? `${nf(r.dbh)}cm${r.block ? tr(" (같은 구간 대표값 의심)") : ""}` : tr("미상(측정 필요 · 둘레를 재 주세요)")),
    el("dt", {}, tr("데이터 품질")), el("dd", {}, tr("등급 {grade}", { grade: r.grade })),
    ...extra);
}
const treeLabel = (r, name) => tr("{species} 가로수 {id}", { species: name || tr(r.species), id: r.id });
function navButton(r, name) {
  const d = REGION.directions({ lat: r.lat, lon: r.lon, label: treeLabel(r, name) });
  return el("a", { class: "sq-btn", "aria-label": tr(d.text), href: d.href, target: "_blank", rel: "noopener" }, svg(NAV_SVG));
}
function mapLinks(r, name) {
  const links = REGION.mapLinks({ lat: r.lat, lon: r.lon, label: treeLabel(r, name) });
  return el("div", { class: "map-links" },
    ...links.map(l => el("a", { href: l.href, target: "_blank", rel: "noopener" }, tr(l.text))),
    el("a", { href: `map.html#tree-${encodeURIComponent(r.id)}` }, tr("전체 지도(연구용)")));
}
function view3dButton(r) {
  if (!r.dbh) return null; // 흉고 미상이면 크기를 정할 수 없어 3D 모형을 만들지 않는다
  const btn = el("button", { type: "button", class: "btn ghost" }, "3D · AR");
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const { openTreeViewer } = await import("./tree3d.js");
      const { jenkins_group, alt_group, growth_class, mature_height_class } = r.info;
      openTreeViewer({ tree: { id: r.id, species: r.species, info: r.info, model: { jenkins_group, alt_group, growth_class, mature_height_class, dbh: r.dbh, block: r.block } }, P, form: FORM, token });
    } catch (e) { console.error(e); toast(tr("3D를 열지 못했어요. 네트워크를 확인해 주세요."), true); }
    finally { btn.disabled = false; }
  });
  return btn;
}

// ---------- 친구 맺기 ----------
function dialog(title, body, { confirm = tr("확인"), cancel = tr("취소"), onConfirm }) {
  const d = el("dialog", { class: "sheet-dialog" });
  const form = el("form", { method: "dialog", class: "dialog-form" }, el("h2", {}, title), body,
    el("div", { class: "row end" }, cancel ? el("button", { type: "button", class: "btn ghost", onclick: () => d.close() }, cancel) : null, el("button", { type: "submit", class: "btn" }, confirm)));
  form.addEventListener("submit", async e => { e.preventDefault(); const ok = await onConfirm(form); if (ok !== false) d.close(); });
  d.append(form);
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}
function befriend(r) {
  const names = NICKNAMES[archetype(r.species, r.info)] || NICKNAMES.generic;
  const input = el("input", { type: "text", name: "name", maxlength: "12", required: true, value: names[Math.floor(Math.random() * names.length)], "aria-label": tr("나무 이름") });
  const preview = figure(r, { size: 150, mood: "proud", caption: input.value });
  input.addEventListener("input", () => { preview.querySelector("figcaption").textContent = input.value || "…"; });
  dialog(tr("나무 이름 짓기"), el("div", { class: "dialog-body" },
    el("div", { class: "preview" }, preview),
    el("p", {}, tr("{dong}의 {species}과(와) 친구가 돼요. 이름을 지어 주세요.", { dong: r.road !== NO_ROAD ? r.road : r.dong || tr("이 자리"), species: tr(r.species) })),
    el("div", { class: "row" }, input, ...names.map(n => el("button", { type: "button", class: "chip btn-chip", onclick: () => { input.value = tr(n); input.dispatchEvent(new Event("input")); } }, tr(n)))),
    el("p", { class: "hint" }, cloudOn() ? tr("내 나무는 이 기기에 저장되고, 온라인에도 올라가요.") : tr("보호자 기록은 이 기기의 브라우저에 저장돼요."))), {
    confirm: tr("친구 맺기"),
    onConfirm: async form => {
      const name = form.name.value.trim();
      if (!name) return false;
      const rec = { id: r.id, name, since: new Date().toISOString(), points: 0 };
      if (reg.isUserTree(r.id)) await reg.keepCopy(r.id);
      await db.putTree(rec);
      await refreshMine();
      const t = myTree(r.id);
      if (cloudOn()) cloud.api.follow({ id: t.id, name, species: t.species, dong: t.dong, since: rec.since }).catch(err => console.warn(tr("서버 친구 맺기 실패"), err));
      const ctx = chatContext(t);
      await db.addMessage({ treeId: r.id, t: new Date().toISOString(), from: "tree", text: greeting(ctx) });
      const p = proactive(ctx);
      if (p) await db.addMessage({ treeId: r.id, t: new Date(Date.now() + 1000).toISOString(), from: "tree", text: p.text, activity: p.activity });
      toast(tr("{name}과(와) 친구가 되었어요", { name: name }));
      // 나무 화면(#tree/<id>)에서 맺으면 주소가 같아 hashchange가 없으므로 직접 다시 그린다
      if (location.hash === `#tree/${encodeURIComponent(r.id)}`) route(); else go(`#tree/${encodeURIComponent(r.id)}`);
    },
  });
  setTimeout(() => input.select(), 50);
}

// ---------- 4. SNS 홈 ----------
async function renderSNS() {
  await refreshMine();
  const box = $("#s-sns");
  if (!state.my.length) {
    const sample = S.species[0];
    box.replaceChildren(el("div", { class: "page-inner" },
      el("header", { class: "screen-head" }, el("div", {}, el("p", { class: "eyebrow" }, tr("나무 SNS")), el("h1", {}, tr("내 나무"))), weatherChip()),
      el("div", { class: "empty-state" }, svg(treeSVG({ species: sample.species, info: S.species_info[sample.species], dbh: sample.median_dbh, form: FORM, season, mood: "sad", size: 150 })),
        el("p", {}, tr("아직 친구가 된 나무가 없어요. 우리 동네 가로수를 찾아 첫 친구를 맺어 보세요.")),
        el("a", { class: "btn big", href: "#map" }, tr("우리동네 나무 찾기")))));
    return;
  }
  const today = new Date();
  const totals = state.my.reduce((acc, t) => {
    const posts = postsOf(t.id);
    acc.year += uptakeBetween(t.annualKg, new Date(t.since), today, P);
    acc.practice += practiceKg(posts);
    acc.protected += protectedKg(t, posts);
    acc.points += t.points || 0;
    return acc;
  }, { year: 0, practice: 0, protected: 0, points: 0 });
  const lv = levelOf(totals.points);
  const stories = el("div", { class: "my-trees" }, ...state.my.map(t => {
    const mood = treeMood(t, postsOf(t.id));
    return el("a", { class: "my-tree", href: `#tree/${encodeURIComponent(t.id)}` }, figure(t, { size: 120, mood }), el("b", {}, t.name), el("span", { class: "sub" }, `${tr(t.species)} · ${MOOD_KO[mood]}`));
  }), el("a", { class: "my-tree add", href: "#map" }, el("span", { class: "add-box" }, "+"), el("b", {}, tr("친구 추가"))));
  const feed = el("div", { class: "feed" }, ...(state.posts.length ? state.posts.map(postCard) : [el("p", { class: "empty" }, tr("아직 기록이 없어요. 돌봄이나 생활 실천을 기록하면 여기에 쌓여요.")),
    el("div", { class: "empty-next" }, el("button", { type: "button", class: "btn", onclick: () => { go(`#tree/${encodeURIComponent(state.my[0].id)}`); openActivity(state.my[0], "care"); } }, tr("🌳 {name} 돌봄 기록하기", { name: state.my[0].name })))]));
  box.replaceChildren(el("div", { class: "page-inner" },
    el("header", { class: "screen-head" }, el("div", {}, el("p", { class: "eyebrow" }, tr("나무 SNS")), el("h1", {}, tr("내 나무"))), weatherChip()),
    stories,
    el("div", { class: "kpis tight" },
      kpi(tr("함께한 뒤 나무가 흡수"), ...mass(totals.year), tr("친구 맺은 날부터(추정)")),
      kpi(tr("돌보는 동안 흡수"), ...mass(totals.protected), tr("돌봄 뒤 {care_effect_days}일 기준", { care_effect_days: ACT.protection.care_effect_days })),
      kpi(tr("내 생활 실천 감축(추정)"), ...mass(totals.practice), tr("실천 기록을 평균 계수로 환산")),
      kpi(tr("기여 점수"), nf(totals.points), tr("점"), lv.next ? tr("{name} · 다음까지 {next}점", { name: lv.name, next: lv.next }) : lv.name)),
    el("div", { class: "row end" }, infoButton(recordHelpers(), tr("감축량·흡수량은 추정이에요"))),
    el("a", { class: "card link-card", href: "#profile" }, el("span", {}, el("b", {}, tr("생활 실천 · 동네 순위")), el("span", { class: "sub" }, tr(" 내 프로필에서 기록하고 확인해요"))), el("span", { class: "chev", "aria-hidden": "true" }, "›")),
    el("h2", {}, tr("기록")), feed));
}
// ---------- 내 프로필 (docs/js/profile.js) ----------
async function renderProfile() {
  await refreshMine();
  await renderProfileScreen($("#s-profile"), { state, ACT, el, nf, mass, massText, kpi, levelOf, postCard, onlineCard, loadRankings, dialog, toast, avatar, saveActivity, cloudOn, rerender: renderProfile, records: recordHelpers() });
}
// 메모·감축 도움말(records.js)에 넘기는 화면 도우미
const recordHelpers = () => ({ el, dialog, toast, ACT, massText });
// 메모를 고치거나 지운 뒤 지금 화면을 같은 자리에서 다시 그린다
async function rerenderHere() {
  const y = window.scrollY;
  const [name, arg] = (location.hash.slice(1).split("?")[0] || "intro").split("/");
  if (name === "tree" && arg) await renderTree(decodeURIComponent(arg));
  else if (name === "sns") await renderSNS();
  else if (name === "profile") await renderProfile();
  else await refreshMine();
  window.scrollTo(0, y);
}
function postCard(p) {
  const t = myTree(p.treeId);
  if (!t) return null;
  if (isMemo(p)) return memoCard(p, t);
  const card = el("article", { class: "post" },
    el("header", {}, avatar(t, { size: 36 }), el("div", {}, el("a", { href: `#tree/${encodeURIComponent(t.id)}` }, el("b", {}, t.name)), el("span", { class: "sub" }, ` · ${tr(t.species)} · ${timeAgo(p.t)}`))),
    p.photo ? el("img", { class: "post-photo", src: URL.createObjectURL(p.photo), alt: p.label || tr("사진") }) : null,
    el("p", {}, el("span", { class: "act-icon" }, p.icon || ""), " ", el("b", {}, tr(p.label)), p.circ ? tr(" · 둘레 {circ}cm", { circ: nf(p.circ) }) : "", p.text ? ` — ${p.text}` : ""),
    el("div", { class: "badges" }, p.points ? el("span", { class: "badge" }, tr("+{points}점", { points: p.points })) : null,
      p.kg ? el("span", { class: "badge green" }, tr("−{p} CO₂ (추정)", { p: massText(p.kg) })) : null,
      p.kind === "care" ? el("span", { class: "badge soft" }, tr("돌봄")) : p.kind === "practice" ? el("span", { class: "badge soft" }, tr("생활 실천")) : null,
      isProof(p) ? el("span", { class: "badge proof" }, tr("📷 인증")) : null));
  return card;
}
// 메모(관찰 일기): 점수·감축 없이 글과 사진만, 고치기·지우기
function memoCard(p, t) {
  return el("article", { class: "post memo", "data-pid": p.pid },
    el("header", {}, avatar(t, { size: 36 }), el("div", {}, el("a", { href: `#tree/${encodeURIComponent(t.id)}` }, el("b", {}, t.name)), el("span", { class: "sub" }, ` · ${timeAgo(p.t)}${p.edited ? tr(" · 고침") : ""}`))),
    p.photo ? el("img", { class: "post-photo", src: URL.createObjectURL(p.photo), alt: tr("메모 사진") }) : null,
    p.text ? el("p", { class: "memo-text" }, p.text) : null,
    el("div", { class: "badges" }, el("span", { class: "badge memo" }, tr("📝 메모")), el("span", { class: "badge soft" }, tr("기기에만 저장")),
      el("span", { class: "memo-tools" },
        el("button", { type: "button", class: "btn ghost small", onclick: () => openMemo(recordHelpers(), t, p, rerenderHere) }, tr("고치기")),
        el("button", { type: "button", class: "btn ghost small danger", onclick: () => deleteMemo(recordHelpers(), p, rerenderHere) }, tr("지우기")))));
}

// ---------- 나무 프로필 ----------
async function renderTree(id) {
  await refreshMine();
  const t = myTree(id);
  const box = $("#s-tree");
  if (!t) {
    const i = T.id.indexOf(id);
    const r = i < 0 ? reg.record(id) : treeRecord(i);
    if (!r) { box.replaceChildren(el("div", { class: "page-inner" }, el("p", { class: "empty" }, tr("나무를 찾을 수 없어요.")))); return; }
    box.replaceChildren(el("div", { class: "page-inner" }, el("div", { class: "card tree-card" }, el("div", { class: "tree-card-head" }, avatar(r, { size: 72 }), el("div", {}, el("h2", {}, tr(r.species)), el("div", { class: "id" }, r.road))),
      el("div", { class: "row" }, el("button", { type: "button", class: "btn", onclick: () => befriend(r) }, tr("친구 맺기 · 보호자 되기")), el("a", { class: "btn ghost", href: "#map" }, tr("동네 찾기"))))));
    return;
  }
  const posts = postsOf(id);
  if (lastFeedTree !== id) treeFeedFilter = "all";
  lastFeedTree = id;
  const shown = treeFeedFilter === "memo" ? posts.filter(isMemo) : posts;
  const today = new Date();
  const todayKg = dailyUptake(t.annualKg, today, P), yearKg = uptakeBetween(t.annualKg, new Date(t.since), today, P);
  const prot = protectedKg(t, posts), prac = practiceKg(posts);
  const lv = levelOf(t.points || 0);
  const days = Math.max(1, Math.floor((today - new Date(t.since)) / DAY) + 1);
  const mood = treeMood(t, posts);
  const measured = posts.find(p => p.circ);
  const lastCare = posts.find(p => p.kind === "care");
  const sug = careSuggestions({ weather, season, measured: Boolean(measured), lastCareDays: lastCare ? (Date.now() - new Date(lastCare.t)) / DAY : null, species: t.species });
  const uptake = v => (t.seq[1] !== null || t.dbh ? mass(v) : [tr("흉고 미상"), ""]);
  const nameBtn = el("button", { type: "button", class: "name-btn", onclick: () => renameTree(t), title: tr("이름 바꾸기") }, el("h1", {}, t.name), el("span", { class: "edit" }, "✎"));
  setTitle(t.name);
  box.replaceChildren(el("div", { class: "page-inner" },
    el("div", { class: "row end" }, weatherChip()),
    el("div", { class: "profile-head" }, figure(t, { size: 150, mood }),
      el("div", { class: "profile-info" }, nameBtn,
        el("div", { class: "sub" }, `${tr(t.species)} · ${t.road}${t.dong ? " · " + t.dong : ""}`),
        el("div", { class: "sub" }, tr("친구 {days}일째 · {name} · {points}점", { days, name: lv.name, points: nf(t.points || 0) })),
        el("div", { class: "mood" }, MOOD_KO[mood]))),
    // 자주 하는 행동은 위쪽 한 줄 빠른 버튼으로(파일럿: '복잡하다'·'비효율적' 점수가 가장 낮았다)
    el("nav", { class: "quick-row", "aria-label": tr("빠른 기록") },
      el("button", { type: "button", class: "quick primary", onclick: () => openActivity(t, "care") }, el("span", { "aria-hidden": "true" }, "🌳"), tr("돌봄 기록")),
      el("button", { type: "button", class: "quick", onclick: () => openActivity(t, "care", "observe") }, el("span", { "aria-hidden": "true" }, "📷"), tr("사진")),
      el("a", { class: "quick", href: `#chat/${encodeURIComponent(id)}` }, el("span", { "aria-hidden": "true" }, "💬"), tr("대화")),
      el("a", { class: "quick", href: `#profile?tree=${encodeURIComponent(id)}` }, el("span", { "aria-hidden": "true" }, "🌱"), tr("생활 실천"))),
    el("div", { class: "actions more" },
      el("a", { class: "btn ghost small", href: `#photo/${encodeURIComponent(id)}` }, tr("🖼️ 사진·캐릭터·AR")),
      el("button", { type: "button", class: "btn ghost small", onclick: () => openMemo(recordHelpers(), t, null, () => { treeFeedFilter = "memo"; return rerenderHere(); }) }, tr("📝 메모")),
      t.dbh ? view3dButton(t) : null),
    el("div", { class: "kpis tight" },
      kpi(tr("오늘 흡수"), ...uptake(todayKg), tr("이 나무, 오늘 하루(추정)")),
      kpi(tr("함께한 뒤 흡수"), ...uptake(yearKg), tr("{KR}부터", { KR: new Date(t.since).toLocaleDateString(locale()) })),
      kpi(tr("돌보는 동안 흡수"), ...uptake(prot), tr("돌봄 뒤 {care_effect_days}일 기준", { care_effect_days: ACT.protection.care_effect_days })),
      kpi(tr("내 실천 감축(추정)"), ...mass(prac), tr("이 나무와 함께 기록한 실천"))),
    el("div", { class: "row end" }, infoButton(recordHelpers(), tr("흡수량·감축량은 추정이에요"))),
    sug.length ? el("section", { class: "card suggest" }, el("div", { class: "k" }, tr("{name}의 오늘 부탁", { name: t.name })),
      ...sug.map(s => el("div", { class: "sug" }, el("p", {}, s.text, el("span", { class: "why" }, ` (${s.why})`)),
        el("button", { type: "button", class: "btn small", onclick: () => openActivity(t, "care", s.activity) }, tr("지금 기록"))))) : null,
    el("section", { class: "card" }, el("div", { class: "k" }, tr("한 해 CO₂ 흡수(추정)")),
      el("div", { class: "big num" }, t.seq[1] !== null ? `${kg(t.seq[0])}~${kg(t.seq[2])}` : t.dbh || t.user ? "-" : tr("흉고 미상"), el("small", {}, t.seq[1] !== null || t.dbh || t.user ? tr("kg/년") : "")),
      el("p", { class: "limit" }, tr("{dbh}도시 생육 보정은 해외 기준을 썼고 국내 도시수목 상대생장식이 없어 대리식을 적용했습니다.{block}{cm}", { dbh: t.user && !t.dbh ? tr("둘레를 재서 기록하면(돌봄 기록 → 둘레 재기) 흡수량을 계산할 수 있어요. ") : "", block: t.block ? tr(" 이 구간의 흉고는 대표값으로 보여 범위를 넓게 잡았습니다.") : "", cm: measured ? tr(" 내가 잰 둘레 {circ}cm(흉고 {circ2}cm)가 기록되어 있어요.", { circ: nf(measured.circ), circ2: nf(circumferenceToDbh(measured.circ), 1) }) : "" }))),
    coGuardianBlock(t),
    // 위치·식별 정보는 처음 확인할 때만 필요해 오늘 흡수량·부탁 아래로 내렸다
    el("section", { class: "card where" }, el("div", { class: "k" }, tr("이 나무가 서 있는 곳")),
      el("div", { class: "minimap small", id: "treeMap", role: "region", "aria-label": tr("{name} 위치 지도", { name: t.name }) }),
      el("div", { class: "row" }, el("a", { class: "btn small", id: "viewOnMap", href: `#map?tree=${encodeURIComponent(id)}` }, tr("지도에서 보기"))),
      t.user ? reg.identRows(t) : identRows(t), mapLinks(t, t.name),
      el("p", { class: "limit" }, t.user ? tr("시민이 직접 등록한 위치예요(미검증). {agency} 가로수 대장에는 없는 나무예요.") : tr("공공데이터의 좌표와 관리번호예요. 현장에서 같은 나무인지 확인하려면 관리번호 표찰(있는 경우)과 도로·구간을 함께 보세요."))),
    el("h2", {}, tr("{name}의 기록 {posts}건", { name: t.name, posts: posts.length })),
    feedFilter(t, posts),
    el("div", { class: "feed" }, ...(shown.length ? shown.map(postCard) : [el("p", { class: "empty" }, treeFeedFilter === "memo" ? tr("아직 메모가 없어요. '📝 메모'로 오늘 본 모습을 적어 보세요.") : tr("첫 기록을 남겨 보세요.")),
      treeFeedFilter === "memo" ? null : el("div", { class: "empty-next" }, el("button", { type: "button", class: "btn", onclick: () => openActivity(t, "care") }, tr("🌳 돌봄 기록하기")))])),
    el("div", { class: "row end" }, el("button", { type: "button", class: "btn ghost small danger", onclick: () => unfriend(t) }, tr("친구 끊기")))));
  const mapBox = $("#treeMap");
  createMiniMap(mapBox, { center: [t.lon, t.lat], zoom: 18, token }).then(mm => {
    if (!document.body.contains(mapBox)) { mm.remove(); return; }
    mm.setTrees([{ i: t.i, lon: t.lon, lat: t.lat, label: t.name }]);
    mm.setSelected({ lon: t.lon, lat: t.lat });
  }).catch(err => { mapBox.replaceChildren(el("p", { class: "empty" }, tr("지도를 불러오지 못했어요 ({message})", { message: err.message }))); });
}
// 나무 기록 거르기: 전체 / 메모만(관찰 일기 모아 보기)
let treeFeedFilter = "all", lastFeedTree = null;
function feedFilter(t, posts) {
  const memos = posts.filter(isMemo).length;
  const chip = (key, label) => el("button", { type: "button", class: "chip btn-chip", "aria-pressed": String(treeFeedFilter === key), onclick: () => { treeFeedFilter = key; rerenderHere(); } }, label);
  return el("div", { class: "feed-filter", role: "group", "aria-label": tr("기록 거르기") }, chip("all", tr("전체 {posts}", { posts: posts.length })), chip("memo", tr("📝 메모 {memos}", { memos })));
}
function renameTree(t) {
  const input = el("input", { type: "text", name: "name", maxlength: "12", required: true, value: t.name, "aria-label": tr("나무 이름") });
  dialog(tr("이름 바꾸기"), el("div", { class: "dialog-body" }, input), { confirm: tr("저장"), onConfirm: async form => {
    const name = form.name.value.trim();
    if (!name) return false;
    await db.putTree({ id: t.id, name, since: t.since, points: t.points || 0 });
    if (cloudOn()) cloud.api.follow({ id: t.id, name, species: t.species, dong: t.dong, since: t.since }).catch(() => {});
    await renderTree(t.id);
  } });
  setTimeout(() => input.select(), 50);
}
function unfriend(t) {
  dialog(tr("친구를 끊을까요?"), el("p", { class: "dialog-body" }, tr("{name}과(와)의 기록(사진·메모·대화 포함)이 이 기기에서 지워져요.", { name: t.name })), { confirm: tr("끊기"), onConfirm: async () => {
    await db.deleteTree(t.id);
    await refreshMine();
    if (cloudOn()) cloud.api.unfollow(t.id).catch(err => console.warn(tr("서버 친구 끊기 실패"), err));
    toast(tr("{name}과(와) 헤어졌어요", { name: t.name }));
    go("#sns");
  } });
}

// ---------- 활동 기록 ----------
function openActivity(t, kind, presetId = null) {
  const items = kind === "care" ? ACT.care : ACT.practice;
  let picked = presetId ? items.find(a => a.id === presetId) : null;
  const list = el("div", { class: "act-list" }, ...items.map(a => el("button", { type: "button", class: "act", "aria-pressed": String(picked?.id === a.id), onclick: () => { picked = a; for (const b of list.children) b.setAttribute("aria-pressed", String(b === btn)); renderForm(); }, "data-id": a.id },
    el("span", { class: "act-icon" }, a.icon), el("span", { class: "act-label" }, tr(a.label)), el("span", { class: "act-sub" }, tr("+{points}점{a}", { points: a.points, a: a.kg ? tr(" · −{a}/{per} (추정)", { a: massText(a.kg), per: tr(a.per) }) : a.kg === null ? tr(" · 점수만") : "" })))));
  const btn = null;
  const formBox = el("div", { class: "act-form" });
  // 사진: 앱 안 카메라로 바로 찍거나 앨범에서 고른다(활동을 바꿔도 고른 사진은 남는다)
  const photo = photoField({ label: tr("사진"), compress: f => compressImage(f), toast, hint: tr("나무가 잘 보이게 맞추고 가운데 버튼을 눌러요.") });
  const renderForm = () => {
    for (const b of list.children) b.setAttribute("aria-pressed", String(b.dataset.id === picked?.id));
    if (!picked) { formBox.replaceChildren(); return; }
    formBox.replaceChildren(...[
      picked.hint ? el("p", { class: "hint" }, tr(picked.hint)) : null,
      picked.basis ? el("p", { class: "hint" }, tr("환산 근거: {basis}", { basis: tr(picked.basis) })) : null,
      picked.needs === "circ" ? el("div", { class: "row" }, el("input", { type: "number", name: "circ", min: "5", max: "700", step: "0.5", inputmode: "decimal", required: true, placeholder: tr("둘레 cm"), "aria-label": tr("흉고둘레(cm)") }), el("span", {}, tr("cm (땅에서 1.2m 높이)"))) : null,
      (photo.node.querySelector(".photo-label").textContent = tr("사진 {photo}", { photo: picked.needs === "photo" ? tr("(필수)") : tr("(선택)") }), photo.node),
      el("textarea", { name: "text", maxlength: "200", placeholder: tr("한마디 (선택)") })].filter(Boolean));
  };
  renderForm();
  dialog(kind === "care" ? tr("{name} 돌봄 기록", { name: t.name }) : tr("생활 실천 기록"), el("div", { class: "dialog-body" }, list, formBox), { confirm: tr("기록하기"), onConfirm: async form => {
    if (!picked) { toast(tr("활동을 골라 주세요."), true); return false; }
    if (picked.needs === "photo" && !photo.blob) { toast(tr("사진을 찍거나 골라 주세요."), true); return false; }
    const circ = form.circ ? Number(form.circ.value) || null : null;
    const post = await saveActivity(t, kind, picked, { photo: photo.blob, circ, text: (form.text.value || "").trim() });
    if (!post) return false;
    toast(tr("기록했어요 · +{points}점{picked}", { points: picked.points, picked: picked.kg ? ` · ${cutText(massText, picked.kg)}` : "" }));
    // 사진을 올리면 실제 나무와 캐릭터를 나란히 보여 준다
    if (photo.blob) go(`#photo/${encodeURIComponent(t.id)}`);
    else if (location.hash.startsWith("#chat/")) renderChat(t.id);
    else renderTree(t.id);
  } });
}
// 활동 한 건 저장: 하루 한도 → 게시물 → 점수 → 서버 전송 → 나무의 반응. 실패하면 null
async function saveActivity(t, kind, picked, { photo = null, circ = null, text = "", ar = false } = {}) {
  const todayCount = postsOf(t.id).filter(p => p.activity === picked.id && dayKey(new Date(p.t)) === dayKey(new Date())).length;
  if (todayCount >= ACT.daily_limit_per_tree) { toast(tr("오늘은 '{label}'을(를) 이미 {todayCount}번 기록했어요.", { label: tr(picked.label), todayCount }), true); return null; }
  const post = { treeId: t.id, t: new Date().toISOString(), kind, activity: picked.id, label: picked.label, icon: picked.icon, points: picked.points, kg: picked.kg || 0, text, photo, circ, ar };
  await db.addPost(post);
  const points = (t.points || 0) + picked.points;
  await db.putTree({ id: t.id, name: t.name, since: t.since, points });
  await refreshMine();
  const fresh = myTree(t.id), posts = postsOf(t.id);
  syncPost(post, fresh);
  const ctx = { ...chatContext(fresh), protectedKg: protectedKg(fresh, posts), practiceKg: practiceKg(posts), points, gainedPoints: picked.points, gainedKg: picked.kg || 0 };
  await db.addMessage({ treeId: t.id, t: new Date().toISOString(), from: "tree", text: reaction({ ...picked, kind }, ctx) });
  return post;
}

// ---------- 사진 · 캐릭터 · AR ----------
let arStream = null;
function stopCamera() {
  if (!arStream) return;
  for (const track of arStream.getTracks()) track.stop();
  arStream = null;
}
const photosOf = id => treePhotos(postsOf(id)); // 실천 인증·메모 사진은 섞지 않는다

// 실제 나무 사진과 캐릭터를 나란히
async function renderPhoto(id) {
  await refreshMine();
  const t = myTree(id);
  const box = $("#s-photo");
  if (!t) { go(`#tree/${encodeURIComponent(id)}`); return; }
  setTitle(tr("{name} · 사진과 캐릭터", { name: t.name }));
  const photos = photosOf(id);
  const mood = treeMood(t, postsOf(id));
  let current = photos[0] || null;
  const realPane = el("div", { class: "pane real" });
  const renderReal = () => {
    realPane.replaceChildren(current
      ? el("img", { src: URL.createObjectURL(current.photo), alt: tr("{name} 실제 사진", { name: t.name }) })
      : el("div", { class: "pane-empty" }, el("p", {}, tr("아직 실제 사진이 없어요.")), el("button", { type: "button", class: "btn small", onclick: () => openActivity(t, "care", "observe") }, tr("📷 찍어 올리기"))),
      el("div", { class: "pane-label" }, current ? tr("실제 나무 · {KR}{AR}", { KR: new Date(current.t).toLocaleDateString(locale()), AR: current.ar ? " · AR" : "" }) : tr("실제 나무")));
  };
  renderReal();
  const charPane = el("div", { class: "pane char sway" }, svg(treeSVG({ species: t.species, info: t.info, dbh: t.dbh || 15, form: FORM, season, style: "character", mood, seed: hashSeed(t.id), size: 220, label: t.name })),
    el("div", { class: "pane-label" }, tr("{name} 캐릭터 · {mood}", { name: t.name, mood: MOOD_KO[mood] })));
  const thumbs = el("div", { class: "thumbs" }, ...photos.map(p => el("button", { type: "button", class: "thumb", "aria-pressed": String(p === current), "data-pid": p.pid,
    onclick: () => { current = p; renderReal(); for (const b of thumbs.children) b.setAttribute("aria-pressed", String(Number(b.dataset.pid) === p.pid)); } },
    el("img", { src: URL.createObjectURL(p.photo), alt: "" }), el("span", {}, new Date(p.t).toLocaleDateString(locale(), { month: "numeric", day: "numeric" })))));
  box.replaceChildren(el("div", { class: "page-inner" },
    el("p", { class: "small" }, tr("왼쪽은 보호자가 찍은 실제 나무, 오른쪽은 같은 나무의 캐릭터예요. 캐릭터는 수종 상징색으로 그리고, 오늘 기분에 따라 표정이 바뀌어요.")),
    el("div", { class: "compare" }, realPane, charPane),
    photos.length > 1 ? thumbs : null,
    el("div", { class: "actions" },
      el("a", { class: "btn", href: `#ar/${encodeURIComponent(id)}` }, tr("✨ AR로 같이 보기")),
      el("button", { type: "button", class: "btn ghost", onclick: () => openActivity(t, "care", "observe") }, tr("📷 사진 올리기")),
      view3dButton(t)),
    el("p", { class: "hint" }, tr("'AR로 같이 보기'는 카메라 화면에 캐릭터를 세워 실제 나무와 함께 찍는 화면이에요. '3D · AR'은 실제 크기의 3D 모형을 띄워요."))));
}

// 카메라 화면 위에 캐릭터를 세워 실제 나무와 함께 찍는다
async function renderAR(id) {
  await refreshMine();
  const t = myTree(id);
  const box = $("#s-ar");
  if (!t) { go(`#tree/${encodeURIComponent(id)}`); return; }
  setTitle(tr("{name} AR 보기", { name: t.name }));
  stopCamera();
  const mood = treeMood(t, postsOf(id));
  const stage = el("div", { class: "ar-stage" });
  const video = el("video", { autoplay: true, playsinline: true, muted: true, class: "ar-video" });
  const still = el("img", { class: "ar-video", hidden: true, alt: "" });
  const charSvg = svg(treeSVG({ species: t.species, info: t.info, dbh: t.dbh || 15, form: FORM, season, style: "character", mood, seed: hashSeed(t.id), size: 160, label: t.name }));
  const char = el("div", { class: "ar-char" }, charSvg);
  stage.append(video, still, char);
  const pos = { x: 0.5, y: 0.82, scale: 1 }; // 화면 비율 좌표(발끝 기준)
  const place = () => { const w = stage.clientWidth, h = stage.clientHeight; char.style.left = `${pos.x * w}px`; char.style.top = `${pos.y * h}px`; char.style.transform = `translate(-50%, -100%) scale(${pos.scale})`; };
  let drag = null, pinch = null;
  char.addEventListener("pointerdown", e => { drag = { x0: e.clientX, y0: e.clientY, x: pos.x, y: pos.y }; char.setPointerCapture(e.pointerId); });
  char.addEventListener("pointermove", e => {
    if (!drag) return;
    const r = stage.getBoundingClientRect();
    pos.x = Math.min(1, Math.max(0, drag.x + (e.clientX - drag.x0) / r.width));
    pos.y = Math.min(1.05, Math.max(0.15, drag.y + (e.clientY - drag.y0) / r.height));
    place();
  });
  for (const ev of ["pointerup", "pointercancel"]) char.addEventListener(ev, () => { drag = null; });
  stage.addEventListener("touchstart", e => { if (e.touches.length === 2) pinch = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), s: pos.scale }; }, { passive: true });
  stage.addEventListener("touchmove", e => {
    if (!pinch || e.touches.length !== 2) return;
    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    pos.scale = Math.min(2.5, Math.max(0.4, pinch.s * d / pinch.d)); size.value = pos.scale; place();
  }, { passive: true });
  stage.addEventListener("touchend", () => { pinch = null; }, { passive: true });
  const size = el("input", { type: "range", min: "0.4", max: "2.5", step: "0.05", value: "1", "aria-label": tr("캐릭터 크기") });
  size.addEventListener("input", () => { pos.scale = Number(size.value); place(); });
  const status = el("p", { class: "small ar-status" }, tr("카메라를 여는 중…"));
  const file = el("input", { type: "file", accept: "image/*", hidden: true });
  let source = null; // "camera" | "image"
  file.addEventListener("change", () => {
    const f = file.files[0];
    if (!f) return;
    stopCamera(); video.hidden = true; still.hidden = false; still.src = URL.createObjectURL(f); source = "image";
    status.textContent = tr("고른 사진 위에 캐릭터를 끌어다 놓고 '찍어서 올리기'를 누르세요.");
  });
  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) { status.textContent = tr("이 브라우저는 카메라를 지원하지 않아요. 사진을 골라 캐릭터를 얹어 볼 수 있어요."); return; }
    try {
      arStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
      video.srcObject = arStream; video.hidden = false; still.hidden = true; source = "camera";
      status.textContent = tr("실제 나무에 카메라를 맞추고, 캐릭터를 끌어서 나무 옆에 세운 뒤 찍어 주세요.");
    } catch {
      status.textContent = tr("카메라를 쓸 수 없어요(권한 또는 기기). 대신 사진을 골라 캐릭터를 얹어 볼 수 있어요.");
    }
  }
  const capture = async () => {
    if (!source) { file.click(); return; }
    const srcEl = source === "camera" ? video : still;
    const sw = source === "camera" ? video.videoWidth : still.naturalWidth, sh = source === "camera" ? video.videoHeight : still.naturalHeight;
    if (!sw || !sh) { toast(tr("아직 화면이 준비되지 않았어요."), true); return; }
    const c = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(sw, sh));
    c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
    const ctx = c.getContext("2d");
    ctx.drawImage(srcEl, 0, 0, c.width, c.height);
    // 화면(object-fit: cover)에서 캐릭터가 놓인 자리를 원본 좌표로 옮긴다
    const r = stage.getBoundingClientRect(), cr = charSvg.getBoundingClientRect();
    const k = Math.max(r.width / c.width, r.height / c.height), offX = (r.width - c.width * k) / 2, offY = (r.height - c.height * k) / 2;
    const img = new Image();
    const url = URL.createObjectURL(new Blob([charSvg.outerHTML], { type: "image/svg+xml" }));
    try {
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error(tr("캐릭터를 그리지 못했어요."))); img.src = url; });
      ctx.drawImage(img, (cr.left - r.left - offX) / k, (cr.top - r.top - offY) / k, cr.width / k, cr.height / k);
    } finally { URL.revokeObjectURL(url); }
    const blob = await new Promise(res => c.toBlob(res, "image/jpeg", 0.85));
    const observe = ACT.care.find(a => a.id === "observe");
    const post = await saveActivity(t, "care", observe, { photo: blob, text: tr("캐릭터와 함께 찍은 AR 사진"), ar: true });
    if (post) { toast(tr("AR 사진을 올렸어요 · +{points}점", { points: observe.points })); go(`#photo/${encodeURIComponent(id)}`); }
  };
  box.replaceChildren(el("div", { class: "ar-wrap" }, stage,
    el("div", { class: "ar-controls" }, status,
      el("label", { class: "range" }, tr("크기"), size, el("output", {}, "")),
      el("div", { class: "row" },
        el("button", { type: "button", class: "btn", onclick: capture }, tr("📸 찍어서 올리기")),
        el("button", { type: "button", class: "btn ghost", onclick: () => file.click() }, tr("🖼️ 사진 고르기")),
        view3dButton(t)), file,
      el("p", { class: "hint" }, tr("카메라 화면 위에 캐릭터를 얹는 방식이에요. 실제 크기의 3D 모형은 '3D · AR'(안드로이드 Chrome, iOS Safari)로 띄워요.")))));
  requestAnimationFrame(place);
  new ResizeObserver(place).observe(stage);
  await startCamera();
}

// ---------- 공동보호자 ----------
function coGuardianBlock(t) {
  const box = el("section", { class: "card co" });
  if (!cloudOn()) {
    box.append(el("div", { class: "k" }, tr("공동보호자")),
      el("p", { class: "limit" }, cloud.configured() ? tr("온라인에 참여하면 이 나무를 함께 돌보는 보호자를 보고 대화할 수 있어요.") : tr("공동보호자 대화는 서버 연결 뒤에 열려요.")),
      cloud.configured() ? el("div", { class: "row" }, el("button", { type: "button", class: "btn small", onclick: joinDialog }, tr("온라인 참여하기"))) : null);
    return box;
  }
  box.append(el("div", { class: "k" }, tr("공동보호자")), el("p", { class: "small", id: "coList" }, tr("불러오는 중…")),
    el("div", { class: "row" }, el("a", { class: "btn small", href: `#group/${encodeURIComponent(t.id)}` }, tr("👥 공동보호자 대화"))));
  cloud.api.treeGuardians(t.id).then(rows => {
    const others = (rows || []).filter(r => r.guardian_id !== cloud.userId());
    const p = box.querySelector("#coList");
    p.textContent = others.length ? tr("{others}명이 함께 돌봐요: {tree_name}", { others: others.length, tree_name: others.map(r => `${r.nickname}(${r.tree_name})`).join(", ") }) : tr("아직 나 혼자 돌보고 있어요. 이웃을 초대해 보세요.");
  }).catch(err => { box.querySelector("#coList").textContent = tr("불러오지 못했어요 ({message})", { message: err.message }); });
  return box;
}
async function renderGroup(id) {
  await refreshMine();
  const t = myTree(id);
  const box = $("#s-group");
  if (!t) { go(`#tree/${encodeURIComponent(id)}`); return; }
  if (!cloudOn()) { box.replaceChildren(el("div", { class: "page-inner" }, el("p", { class: "empty" }, tr("온라인에 참여해야 공동보호자 대화를 열 수 있어요.")), el("div", { class: "row" }, el("a", { class: "btn ghost", href: `#tree/${encodeURIComponent(id)}` }, tr("← 돌아가기"))))); return; }
  const list = el("div", { class: "msgs", role: "log", "aria-live": "polite" });
  const mood = treeMood(t, postsOf(id));
  let lastId = 0, lastDay = "";
  const myId = cloud.userId();
  const appendItem = m => {
    const d = m.t.slice(0, 10);
    if (d !== lastDay) { list.append(el("div", { class: "day" }, new Date(m.t).toLocaleDateString(locale(), { month: "long", day: "numeric", weekday: "short" }))); lastDay = d; }
    if (m.kind === "activity") {
      list.append(el("div", { class: "event" }, tr("{m}님이 {label} 기록 · +{points}점{m2}", { m: m.nickname, label: tr(m.label), points: m.points, m2: m.kg ? ` · ${cutText(massText, Number(m.kg))}` : "" })));
      return;
    }
    const mine = m.guardian_id === myId;
    list.append(el("div", { class: `bubble ${mine ? "me" : "tree"}` }, mine ? null : el("span", { class: "who-avatar" }, m.nickname.slice(0, 1)),
      el("div", { class: "bubble-body" }, mine ? null : el("b", { class: "who" }, m.nickname), el("p", {}, m.body),
        el("time", { datetime: m.t }, new Date(m.t).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })))));
  };
  const load = async (first = false) => {
    try {
      const msgs = await cloud.api.messages(id, lastId);
      let items = (msgs || []).map(m => ({ ...m, kind: "message" }));
      if (first) {
        const feed = await cloud.api.treeFeed(id, 20);
        items = items.concat((feed || []).map(a => ({ ...a, kind: "activity" }))).sort((a, b) => (a.t < b.t ? -1 : 1));
      }
      if (!items.length && first) list.append(el("p", { class: "empty" }, tr("{name}의 보호자 방이에요. 함께 돌보는 이웃에게 첫 인사를 남겨 보세요.", { name: t.name })));
      for (const m of items) { appendItem(m); if (m.kind === "message") lastId = Math.max(lastId, m.id); }
      if (items.length) window.scrollTo(0, document.body.scrollHeight);
    } catch (err) { if (first) list.append(el("p", { class: "empty" }, tr("불러오지 못했어요 ({message})", { message: err.message }))); }
  };
  const input = el("input", { type: "text", name: "text", maxlength: "500", placeholder: tr("공동보호자에게 메시지…"), autocomplete: "off", "aria-label": tr("메시지") });
  const composer = el("form", { class: "composer", onsubmit: async e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.disabled = true;
    try { await cloud.api.sendMessage(id, text); input.value = ""; await load(); }
    catch (err) { toast(tr("보내지 못했어요: {message}", { message: err.message }), true); }
    finally { input.disabled = false; input.focus(); }
  } }, input, el("button", { type: "submit", class: "btn" }, tr("보내기")));
  setTitle(tr("{name} 보호자 방", { name: t.name }));
  box.replaceChildren(el("div", { class: "chat" },
    el("header", { class: "chat-head" }, avatar(t, { size: 40, mood }),
      el("div", {}, el("b", {}, tr("{name} 보호자 방", { name: t.name })), el("span", { class: "sub" }, ` ${tr(t.species)} · ${t.road}`)), el("span", { class: "online" }, `● ${state.profile.nickname}`)),
    el("p", { class: "small", style: "padding:0 16px" }, tr("같은 나무의 보호자끼리 보는 방이에요. 활동 기록도 여기에 보여요.")),
    list, composer));
  await load(true);
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (!document.hidden) load(); }, 8000);
}

// ---------- 대화 ----------
function chatContext(t) {
  const posts = postsOf(t.id);
  const today = new Date();
  const lastCare = posts.find(p => p.kind === "care");
  return { tree: t, weather, season, todayKg: dailyUptake(t.annualKg, today, P), yearKg: cumulativeThisYear(t.annualKg, today, P),
    practiceKg: practiceKg(posts), points: t.points || 0, measured: posts.some(p => p.circ), lastCareDays: lastCare ? (Date.now() - new Date(lastCare.t)) / DAY : null, guardianName: null };
}
async function renderChat(id) {
  await refreshMine();
  const t = myTree(id);
  const box = $("#s-chat");
  if (!t) { go(`#tree/${encodeURIComponent(id)}`); return; }
  let msgs = await db.messagesFor(id);
  // 하루 넘게 조용했고 오늘 날씨 제안이 있으면 나무가 먼저 말을 건다
  const last = msgs[msgs.length - 1];
  if (weather && (!last || Date.now() - new Date(last.t) > DAY)) {
    const p = proactive(chatContext(t));
    if (p && !(last && last.text === p.text)) { await db.addMessage({ treeId: id, t: new Date().toISOString(), from: "tree", text: p.text, activity: p.activity }); msgs = await db.messagesFor(id); }
  }
  const mood = treeMood(t, postsOf(id));
  const list = el("div", { class: "msgs", role: "log", "aria-live": "polite" });
  const bubble = m => {
    const b = el("div", { class: `bubble ${m.from}` }, m.from === "tree" ? avatar(t, { size: 30, mood }) : null,
      el("div", { class: "bubble-body" }, el("p", {}, m.text), m.activity ? el("button", { type: "button", class: "btn small", onclick: () => openActivity(t, "care", m.activity) }, tr("기록하기")) : null,
        el("time", { datetime: m.t }, new Date(m.t).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }))));
    return b;
  };
  let lastDay = "";
  for (const m of msgs) {
    const d = m.t.slice(0, 10);
    if (d !== lastDay) { list.append(el("div", { class: "day" }, new Date(m.t).toLocaleDateString(locale(), { month: "long", day: "numeric", weekday: "short" }))); lastDay = d; }
    list.append(bubble(m));
  }
  const input = el("input", { type: "text", name: "text", maxlength: "200", placeholder: tr("{name}에게 메시지…", { name: t.name }), autocomplete: "off", "aria-label": tr("메시지") });
  const send = async text => {
    text = text.trim();
    if (!text) return;
    const mine = { treeId: id, t: new Date().toISOString(), from: "me", text };
    await db.addMessage(mine);
    list.append(bubble(mine));
    input.value = "";
    list.scrollTop = list.scrollHeight; window.scrollTo(0, document.body.scrollHeight);
    const typing = el("div", { class: "bubble tree typing" }, avatar(t, { size: 30, mood }), el("div", { class: "bubble-body" }, el("span", { class: "dots" }, "···")));
    list.append(typing);
    await new Promise(r => setTimeout(r, 500 + Math.random() * 500));
    const answer = { treeId: id, t: new Date().toISOString(), from: "tree", text: reply(text, chatContext(t)) };
    const p = /뭐 해|뭐해|할 일|도와|해줄/.test(text) ? proactive(chatContext(t)) : null;
    if (p) answer.activity = p.activity;
    await db.addMessage(answer);
    typing.replaceWith(bubble(answer));
    window.scrollTo(0, document.body.scrollHeight);
  };
  const chips = el("div", { class: "chips" }, ...[tr("오늘 어때?"), tr("탄소 얼마나 흡수했어?"), tr("뭐 도와줄까?"), tr("날씨 어때?")].map(q => el("button", { type: "button", class: "chip btn-chip", onclick: () => send(q) }, q)));
  const composer = el("form", { class: "composer", onsubmit: e => { e.preventDefault(); send(input.value); } }, input, el("button", { type: "submit", class: "btn" }, tr("보내기")));
  setTitle(tr("{name}과(와) 대화", { name: t.name }));
  box.replaceChildren(el("div", { class: "chat" },
    el("header", { class: "chat-head" }, avatar(t, { size: 40, mood }),
      el("div", {}, el("b", {}, t.name), el("span", { class: "sub" }, ` ${tr(t.species)} · ${t.road}`)), el("span", { class: "online" }, tr("● 지금 여기"))),
    list, chips, composer));
  requestAnimationFrame(() => { window.scrollTo(0, document.body.scrollHeight); });
}

main();
