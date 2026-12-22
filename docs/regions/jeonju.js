// 전주 지역 설정(원본). 지명·좌표·주소 규칙·지도 링크·수종표처럼 지역에 묶인 값은 모두 여기에 둔다.
// 글자는 한국어 원문 그대로 적고, 화면에 낼 때 js/i18n.js의 tr()이 언어에 맞게 바꾼다.
export default {
  id: "jeonju", lang: "ko", country: "kr", tz: "Asia/Seoul", tzLabel: "한국 시간",
  name: "전주", city: "전주시",
  center: { lon: 127.148, lat: 35.824 }, bbox: [126.95, 35.70, 127.35, 35.95], zoom: 11.6,
  dataDir: "data/",
  // 데이터 출처 표기(현황 화면·나무 카드). 수치는 data/summary.json의 meta가 갖고 있다
  source: { agency: "산림청", edition: "산림청 2025-08-26판", registry: "가로수 관리대장", idLabel: "관리번호" },
  // 동네 단위 이름: area = 지도에 경계를 그리는 단위, legal = 지번 주소의 단위
  adminUnits: { area: "행정동", legal: "법정동" },
  boundarySource: "통계청", // 행정동 경계 출처(검색창 아래 표기)
  geocoder: {
    countrycodes: "kr", acceptLanguage: "ko",
    // 외부 지오코더에 보낼 때 도시 이름을 붙인다
    query: q => (/전주/.test(q) ? q : `전주시 ${q}`),
    // 시·도·구 접두어. '전북'은 '전북대'와 겹치므로 뒤에 '전주'가 올 때만, '전주'는 뒤에 두 글자 이상 남을 때만('전주역'은 그대로) 뗀다
    prefix: /^(전북특별자치도|전라북도|전북도|전북(?=전주)|전주시|전주(?=..)|완산구(?=.)|덕진구(?=.))/,
    // 이름 하나에서 만드는 다른 표기들(대학교 → 대·대학, 고등학교 → 고, 호성동1가 → 호성1가, 끝의 '아파트' 빼기)
    variants: [
      [/아파트$/, ""], [/대학교병원/, "대병원"], [/대학교/, "대"], [/대학교/, "대학"],
      [/여자고등학교$/, "여고"], [/고등학교$/, "고"], [/여자중학교$/, "여중"], [/중학교$/, "중"], [/초등학교$/, "초"],
      [/^(\D+)동(\d+가)$/, "$1$2"],
    ],
  },
  // 나무 카드의 외부 지도 링크. text는 tr()의 키(한국어 원문)
  mapLinks: ({ lat, lon, label }) => [
    { text: "카카오맵 보기", href: `https://map.kakao.com/link/map/${label},${lat},${lon}` },
    { text: "카카오맵 길찾기", href: `https://map.kakao.com/link/to/${label},${lat},${lon}` },
    { text: "구글 지도", href: `https://www.google.com/maps?q=${lat},${lon}` },
  ],
  directions: ({ lat, lon, label }) => ({ text: "카카오맵 길찾기", href: `https://map.kakao.com/link/to/${label},${lat},${lon}` }),
  // 수종표: 데이터(trees.json)의 수종 이름이 키. archetype은 캐릭터 원형, signature는 지도·아바타 상징색, wide는 수관이 넓은 수종
  species: {
    archetype: {
      은행나무: "ginkgo", 벚나무: "cherry", 느티나무: "zelkova", 팽나무: "zelkova", 회화나무: "zelkova",
      이팝나무: "fringe", 단풍나무: "maple", 중국단풍: "maple", 양버즘나무: "plane",
      메타세쿼이아: "conifer", 삼나무: "conifer", 잎갈나무: "conifer", 향나무: "juniper", 히말라야시다: "cedar",
      소나무: "pine", 감나무: "persimmon", 참나무: "oak", 버드나무: "willow", 아까시나무: "locust",
      모감주나무: "goldenrain", 목련: "magnolia", 기타: "generic",
    },
    // 지도에 함께 많이 나오는 수종끼리(300m 칸 안 동시 출현 기준) OKLab ΔE와 색각 이상(적·녹) 시뮬레이션으로 골랐다. tests/web_palette.mjs가 확인한다
    signature: { 벚나무: "#E3609F", 은행나무: "#F2B705", 느티나무: "#2A8540", 이팝나무: "#E8EFE4", 단풍나무: "#9C1F2E", 중국단풍: "#F07A36",
      양버즘나무: "#AE8F5E", 메타세쿼이아: "#A85A28", 회화나무: "#8B6CC9", 히말라야시다: "#2F8FD6", 팽나무: "#1F5A35", 소나무: "#2C5E3E", 감나무: "#F59E3C",
      참나무: "#7A5636", 버드나무: "#62C2A2", 삼나무: "#2D6E73", 아까시나무: "#9BB84A", 잎갈나무: "#C8962E", 모감주나무: "#F2C230", 향나무: "#2F5D3A", 목련: "#F3E9E4", 기타: "#50554E" },
    wide: ["느티나무", "팽나무", "회화나무", "참나무", "양버즘나무"],
    other: "기타",
    // 인트로 화면에 세우는 대표 수종(순서대로)
    intro: ["벚나무", "은행나무", "느티나무", "이팝나무", "양버즘나무", "메타세쿼이아"],
  },
};
