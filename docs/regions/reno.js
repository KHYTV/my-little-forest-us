// 리노(네바다)·UNR 캠퍼스. 자료(data/reno/)는 pipeline/region_reno.py가 공개 자료(Washoe County 공원 수목 인벤토리 2010,
// UNR 캠퍼스 수목 점 2013, Valley Road 조사 2026, OpenStreetMap)로 만든다. 더 나은 자료(리노시 TreeKeeper, UNR 수종 코드표)가 오면 같은 스크립트로 갱신한다.
// 수종 이름은 config/species_reno.csv의 대표 이름(영어)과 같아야 한다.
export default {
  id: "reno", lang: "en", country: "us", tz: "America/Los_Angeles", tzLabel: "Pacific Time",
  name: "Reno", city: "Reno, NV",
  center: { lon: -119.8164, lat: 39.5444 }, // UNR 캠퍼스(Mackay Quad)
  // 리노 시 경계(2021)와 주변 카운티 공원까지 넉넉히. 지도·지오코더·등록 가능 범위에 쓴다
  bbox: [-120.01, 39.37, -119.69, 39.73], zoom: 12,
  dataDir: "data/reno/",
  source: { agency: "Washoe County and UNR", edition: "Washoe County parks inventory 2010 · UNR campus 2013 · OpenStreetMap", registry: "tree inventory", idLabel: "Tree ID" },
  // '동' 자리에 시의회 Ward(5개)와 UNR 캠퍼스, '법정동' 자리에 공원 경계를 쓴다
  adminUnits: { area: "Ward", legal: "Park" },
  boundarySource: "City of Reno · Washoe County · OpenStreetMap",
  // 지금 자료는 공원·캠퍼스 나무라 영어 UI의 'street tree'를 'tree'로 바꾼다. 리노시 가로수 인벤토리를 받으면 지운다
  rewrite: [[/\bstreet-tree\b/g, "tree"], [/\bstreet trees\b/g, "trees"], [/\bstreet tree\b/g, "tree"], [/\bStreet trees\b/g, "Trees"], [/\bStreet tree\b/g, "Tree"]],
  geocoder: {
    countrycodes: "us", acceptLanguage: "en",
    query: q => (/\b(reno|sparks|nv|nevada)\b/i.test(q) ? q : `${q}, Reno, NV`),
    prefix: /^(reno,?\s*(nv|nevada)?,?\s*|university of nevada,?\s*(reno)?\s*)/i,
    variants: [[/\bUniversity of Nevada,? Reno\b/i, "UNR"], [/\bStreet$/i, "St"], [/\bAvenue$/i, "Ave"], [/\bBoulevard$/i, "Blvd"], [/\bDrive$/i, "Dr"]],
  },
  mapLinks: ({ lat, lon, label }) => [
    { text: "구글 지도", href: `https://www.google.com/maps?q=${lat},${lon}` },
    { text: "구글 지도 길찾기", href: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}` },
    { text: "애플 지도", href: `https://maps.apple.com/?ll=${lat},${lon}&q=${encodeURIComponent(label)}` },
  ],
  directions: ({ lat, lon }) => ({ text: "구글 지도 길찾기", href: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}` }),
  species: {
    // 캐릭터 원형. 표에 없는 수종은 species_info의 잎·수관 모양으로 고른다(characters.js archetype)
    archetype: {
      "Siberian elm": "zelkova", "Hackberry": "zelkova", "Japanese zelkova": "zelkova", "Pagoda tree": "zelkova",
      "Austrian pine": "pine", "Scots pine": "pine", "Jeffrey pine": "pine", "Ponderosa pine": "pine", "Mugo pine": "pine", "Other pine": "pine",
      "Blue spruce": "conifer", "Fir": "conifer", "Giant sequoia": "conifer", "Incense cedar": "conifer", "Deodar cedar": "cedar",
      "Juniper": "juniper", "Arborvitae": "juniper", "Cypress": "juniper",
      "Callery pear": "cherry", "Crabapple": "cherry", "Plum": "cherry", "Chokecherry": "cherry", "Cherry": "cherry", "Hawthorn": "cherry", "Dogwood": "cherry",
      "Honeylocust": "locust", "Black locust": "locust", "London planetree": "plane",
      "Northern red oak": "oak", "Pin oak": "oak", "Bur oak": "oak", "English oak": "oak", "Other oak": "oak", "European beech": "oak",
      "Norway maple": "maple", "Red maple": "maple", "Amur maple": "maple", "Sweetgum": "maple", "Quaking aspen": "maple",
      "Willow": "willow", "Goldenrain tree": "goldenrain", "Birch": "ginkgo",
      "White ash": "generic", "Green ash": "generic", "Fremont cottonwood": "generic", "Other cottonwood": "generic", "Russian olive": "generic",
      "Mountain mahogany": "generic", "Staghorn sumac": "generic", "White mulberry": "generic", "Catalpa": "generic", "Horse chestnut": "generic",
      "Linden": "generic", "Alder": "generic", "Other": "generic",
    },
    // 지도 점·목록 아바타·캐릭터 공통 상징색. 같은 공원·캠퍼스에 함께 많은 수종끼리 색이 갈리게 골랐다(초안)
    signature: {
      "Siberian elm": "#1F5A35", "Hackberry": "#2A8540", "Japanese zelkova": "#4F9A5B", "Pagoda tree": "#8B6CC9",
      "Austrian pine": "#2C5E3E", "Scots pine": "#D98E32", "Jeffrey pine": "#8B5A2B", "Ponderosa pine": "#B8732E", "Mugo pine": "#6B8E23", "Other pine": "#3E7A5A",
      "Blue spruce": "#2F8FD6", "Fir": "#3B7D6B", "Giant sequoia": "#A85A28", "Incense cedar": "#39694A", "Deodar cedar": "#5BA7D1",
      "Juniper": "#2F5D3A", "Arborvitae": "#4F8A5A", "Cypress": "#2D6E73",
      "Callery pear": "#E3609F", "Crabapple": "#D9486F", "Plum": "#7A2E3B", "Chokecherry": "#8E2F3A", "Cherry": "#F08CB8", "Hawthorn": "#C04A2F", "Dogwood": "#F3E9E4",
      "Honeylocust": "#9BB84A", "Black locust": "#7FA33E", "London planetree": "#AE8F5E",
      "Northern red oak": "#A53C2F", "Pin oak": "#C8443B", "Bur oak": "#8B6B3F", "English oak": "#7A5636", "Other oak": "#9A7A3A", "European beech": "#B8732E",
      "Norway maple": "#E8B000", "Red maple": "#C8322B", "Amur maple": "#F07A36", "Sweetgum": "#8B2252", "Quaking aspen": "#F2C230",
      "Willow": "#86B55E", "Goldenrain tree": "#E8B52A", "Birch": "#F0D060",
      "White ash": "#8B3A62", "Green ash": "#E3B51E", "Fremont cottonwood": "#62C2A2", "Other cottonwood": "#3BA58B", "Russian olive": "#B7B08A",
      "Mountain mahogany": "#6B7D5A", "Staghorn sumac": "#D0342C", "White mulberry": "#E3C53A", "Catalpa": "#C9B458", "Horse chestnut": "#B5651D",
      "Linden": "#E0B93A", "Alder": "#8A7A3A", "Other": "#50554E",
    },
    wide: ["Siberian elm", "Honeylocust", "London planetree", "Northern red oak", "Bur oak", "English oak", "Other oak", "Hackberry", "Japanese zelkova", "Pagoda tree", "Catalpa", "Fremont cottonwood"],
    other: "Other",
    // 인트로 화면에 세우는 대표 수종(순서대로)
    intro: ["Siberian elm", "Austrian pine", "Fremont cottonwood", "Honeylocust", "Northern red oak", "Quaking aspen"],
  },
};
