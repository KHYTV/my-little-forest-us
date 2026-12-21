// 리노(네바다)·UNR 캠퍼스 시범 지역. 자료(data/reno/)는 UNR Grounds Services·리노시 Urban Forestry의 수목 인벤토리를 받은 뒤
// pipeline의 ArcGIS 어댑터로 만든다. 수종표는 리노·UNR에 흔한 수종으로 먼저 채운 초안이며, 실제 자료의 수종 이름에 맞춰 고친다.
export default {
  id: "reno", lang: "en", country: "us", tz: "America/Los_Angeles", tzLabel: "Pacific Time",
  name: "Reno", city: "Reno, NV",
  center: { lon: -119.8164, lat: 39.5444 }, // UNR 캠퍼스(Mackay Quad)
  bbox: [-119.95, 39.42, -119.70, 39.63], zoom: 12,
  dataDir: "data/reno/",
  source: { agency: "City of Reno / UNR", edition: "tree inventory (pending)", registry: "tree inventory", idLabel: "Tree ID" },
  adminUnits: { area: "Ward", legal: "Neighborhood" },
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
    archetype: {
      "Bradford pear": "cherry", "Callery pear": "cherry", "Crabapple": "cherry", "Flowering cherry": "cherry",
      "Honey locust": "locust", "Black locust": "locust", "Green ash": "zelkova", "Siberian elm": "zelkova", "Zelkova": "zelkova",
      "Norway maple": "maple", "Red maple": "maple", "Chinese pistache": "maple", "London plane": "plane", "Sycamore": "plane",
      "Austrian pine": "pine", "Ponderosa pine": "pine", "Scots pine": "pine", "Blue spruce": "conifer", "Deodar cedar": "cedar",
      "Rocky Mountain juniper": "juniper", "Red oak": "oak", "Bur oak": "oak", "Quaking aspen": "willow", "Cottonwood": "willow",
      "Ginkgo": "ginkgo", "Magnolia": "magnolia", "Golden rain tree": "goldenrain", "Other": "generic",
    },
    signature: {
      "Bradford pear": "#E3609F", "Callery pear": "#E3609F", "Crabapple": "#D9486F", "Flowering cherry": "#F08CB8",
      "Honey locust": "#9BB84A", "Black locust": "#7FA33E", "Green ash": "#2A8540", "Siberian elm": "#1F5A35", "Zelkova": "#2A8540",
      "Norway maple": "#9C1F2E", "Red maple": "#C8322B", "Chinese pistache": "#F07A36", "London plane": "#AE8F5E", "Sycamore": "#C2A574",
      "Austrian pine": "#2C5E3E", "Ponderosa pine": "#3F6F3A", "Scots pine": "#5A7D3C", "Blue spruce": "#2F8FD6", "Deodar cedar": "#2D6E73",
      "Rocky Mountain juniper": "#2F5D3A", "Red oak": "#7A5636", "Bur oak": "#8B6B3F", "Quaking aspen": "#F2C230", "Cottonwood": "#62C2A2",
      "Ginkgo": "#F2B705", "Magnolia": "#F3E9E4", "Golden rain tree": "#E8B52A", "Other": "#50554E",
    },
    wide: ["Honey locust", "Siberian elm", "Zelkova", "London plane", "Sycamore", "Red oak", "Bur oak"],
    other: "Other",
    intro: ["Bradford pear", "Honey locust", "Austrian pine", "Norway maple", "London plane", "Quaking aspen"],
  },
};
