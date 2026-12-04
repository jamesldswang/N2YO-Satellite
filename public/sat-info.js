// 追蹤清單 hover 時顯示的衛星簡介。
// 1. 常見衛星依 NORAD 編號寫好介紹；2. 沒有的依名稱判斷是哪一類（星鏈、GPS…）；
// 3. 都不符合就只依軌道高度說明是哪種軌道。

import { isEn } from './i18n.js';

// { kind: 類別, text: 介紹, facts: [短資訊] }；英文介紹在下面的 EN（同一個 NORAD 編號）
const BY_ID = {
  25544: {
    en: 'ISS (Space Station)',
    name: 'ISS 國際太空站',
    kind: '太空站',
    text: '國際太空站（ISS），由美國、俄羅斯、歐洲、日本、加拿大合作建造，2000 年起一直有太空人常駐。在微重力環境下做生物、材料、醫學等實驗，也是長期太空生活的試驗場。很亮，日落後或日出前常常肉眼就看得到。',
    facts: ['1998 年開始組裝', '約 400–420 km', '約 92 分鐘繞地球一圈'],
  },
  48274: {
    en: 'CSS Tianhe',
    name: '天和核心艙（天宮）',
    kind: '太空站',
    text: '中國天宮太空站的天和核心艙，是太空站的控制中心和太空人主要的生活空間。2022 年問天、夢天兩個實驗艙接上後完成 T 字形組裝，平常有 3 名太空人輪流駐留。',
    facts: ['2021 年發射', '約 380–400 km', '中國載人航天'],
  },
  20580: {
    en: 'Hubble Space Telescope',
    name: '哈伯太空望遠鏡',
    kind: '太空望遠鏡',
    text: '哈伯太空望遠鏡（HST），NASA 和歐洲太空總署合作。主鏡 2.4 公尺，在大氣層外觀測可見光、紫外線和近紅外線，拍下深空影像、幫忙量出宇宙膨脹速率，是史上最有名的科學儀器之一。',
    facts: ['1990 年發射', '約 500 km（慢慢下降中）', '太空人曾 5 次上去維修'],
  },
  42920: {
    en: 'FORMOSAT-5',
    name: '福衛五號',
    kind: '地球觀測',
    text: '福爾摩沙衛星五號（福衛五號），台灣國家太空中心第一顆自主研製的光學遙測衛星。在太陽同步軌道上每天固定時間經過台灣，拍攝國土、災害、農業和環境變化的影像。',
    facts: ['2017 年發射', '約 720 km 太陽同步軌道', '黑白 2 m、彩色 4 m 解析度'],
  },
  43013: {
    en: 'NOAA-20 (JPSS-1)',
    name: 'NOAA-20',
    kind: '氣象',
    text: 'NOAA-20（JPSS-1），美國海洋暨大氣總署的繞極氣象衛星。一天繞地球約 14 圈，每天兩次掃過全球，量測溫度、濕度、雲、海冰、火災等，是全球數值天氣預報的重要資料來源。',
    facts: ['2017 年發射', '約 825 km 太陽同步軌道', '主要儀器 VIIRS、ATMS'],
  },
  54234: {
    en: 'NOAA-21 (JPSS-2)',
    name: 'NOAA-21',
    kind: '氣象',
    text: 'NOAA-21（JPSS-2），NOAA-20 的後繼機，同樣是繞極氣象衛星，和 NOAA-20 在同一軌道上相隔半圈，讓全球觀測更密集。',
    facts: ['2022 年發射', '約 825 km 太陽同步軌道'],
  },
  41836: {
    en: 'Himawari-9',
    name: '向日葵 9 號',
    kind: '氣象（同步）',
    text: '向日葵 9 號（Himawari-9），日本氣象廳的靜止氣象衛星，固定在東經 140.7° 赤道上空，每 10 分鐘拍一次整個東亞到澳洲的半個地球。這個網頁的「衛星雲圖」就是它拍的紅外線影像。',
    facts: ['2016 年發射，2022 年起接替 8 號', '約 35,786 km 地球同步軌道'],
  },
  40267: {
    en: 'Himawari-8',
    name: '向日葵 8 號',
    kind: '氣象（同步）',
    text: '向日葵 8 號（Himawari-8），日本氣象廳的靜止氣象衛星，2015–2022 年負責東亞的雲圖觀測，現在是 9 號的備援。',
    facts: ['2014 年發射', '東經 140.7° 附近'],
  },
  25994: {
    en: 'Terra',
    name: 'Terra',
    kind: '地球觀測',
    text: 'Terra，NASA 地球觀測系統的旗艦衛星，上午經過赤道。MODIS 等儀器長期記錄地表、雲、氣膠、植被和火災，資料從 2000 年累積至今。',
    facts: ['1999 年發射', '約 700 km 太陽同步軌道'],
  },
  27424: {
    en: 'Aqua',
    name: 'Aqua',
    kind: '地球觀測',
    text: 'Aqua，NASA 地球觀測衛星，和 Terra 搭配在下午經過赤道，專門研究地球的水循環：海溫、水氣、雲、降雨和冰雪。',
    facts: ['2002 年發射', '約 700 km 太陽同步軌道'],
  },
  39084: {
    en: 'Landsat 8',
    name: 'Landsat 8',
    kind: '地球觀測',
    text: 'Landsat 8，美國地質調查所和 NASA 的陸地衛星，延續 1972 年開始的 Landsat 系列，記錄土地利用、森林、農業和城市的長期變化。',
    facts: ['2013 年發射', '約 705 km 太陽同步軌道', '30 m 解析度'],
  },
  49260: {
    en: 'Landsat 9',
    name: 'Landsat 9',
    kind: '地球觀測',
    text: 'Landsat 9，和 Landsat 8 搭配，兩顆一起每 8 天就能拍遍全球陸地。',
    facts: ['2021 年發射', '約 705 km 太陽同步軌道'],
  },
  40697: {
    en: 'Sentinel-2A',
    name: '哨兵 2A 號',
    kind: '地球觀測',
    text: '哨兵 2A 號（Sentinel-2A），歐盟哥白尼計畫的多光譜光學衛星，拍攝陸地和沿海，監測植被、農作物和災害。這個網頁拉近台灣時的高解析影像就是用哨兵 2 號的資料拼成的。',
    facts: ['2015 年發射', '約 786 km 太陽同步軌道', '10 m 解析度'],
  },
  42063: {
    en: 'Sentinel-2B',
    name: '哨兵 2B 號',
    kind: '地球觀測',
    text: '哨兵 2B 號（Sentinel-2B），和 2A 號在同一軌道相隔半圈，兩顆一起每 5 天拍遍全球陸地。這個網頁拉近台灣時的高解析影像就是用哨兵 2 號的資料拼成的。',
    facts: ['2017 年發射', '約 786 km 太陽同步軌道', '10 m 解析度'],
  },
  33591: {
    en: 'NOAA-19',
    name: 'NOAA-19',
    kind: '氣象',
    text: 'NOAA-19，美國最後一顆 POES 系列的繞極氣象衛星，已經超過設計壽命很多年，現在由 JPSS 系列（NOAA-20、21）接手。',
    facts: ['2009 年發射', '約 850 km 太陽同步軌道'],
  },
  40069: {
    en: 'Meteor-M 2',
    name: '流星 M2',
    kind: '氣象',
    text: '流星 M2（Meteor-M 2），俄羅斯的繞極氣象衛星，觀測雲、海面溫度和冰雪。',
    facts: ['2014 年發射', '約 830 km 太陽同步軌道'],
  },
  37849: {
    en: 'Suomi NPP',
    name: 'Suomi NPP',
    kind: '氣象',
    text: 'Suomi NPP，NASA 和 NOAA 的繞極衛星，原本是 JPSS 系列的先導機，現在和 NOAA-20、21 一起提供全球天氣和氣候觀測，夜間燈光影像也常用它的 VIIRS。',
    facts: ['2011 年發射', '約 830 km 太陽同步軌道'],
  },
  38771: {
    en: 'MetOp-B',
    name: 'MetOp-B',
    kind: '氣象',
    text: 'MetOp-B，歐洲氣象衛星組織（EUMETSAT）的繞極氣象衛星，上午經過赤道，和美國的下午星互補，量測大氣溫度、濕度和海面風。',
    facts: ['2012 年發射', '約 820 km 太陽同步軌道'],
  },
  43689: {
    en: 'MetOp-C',
    name: 'MetOp-C',
    kind: '氣象',
    text: 'MetOp-C，MetOp 系列第三顆，和 MetOp-B 在同一軌道上，讓歐洲的繞極觀測更密集。',
    facts: ['2018 年發射', '約 820 km 太陽同步軌道'],
  },
  39634: {
    en: 'Sentinel-1A',
    name: '哨兵 1A 號',
    kind: '地球觀測',
    text: '哨兵 1A 號（Sentinel-1A），歐盟哥白尼計畫的合成孔徑雷達衛星。雷達不怕雲和黑夜，用來監測地層下陷、地震變形、洪水、海冰和船隻。',
    facts: ['2014 年發射', '約 693 km 太陽同步軌道', 'C 波段雷達'],
  },
  41240: {
    en: 'Jason-3',
    name: 'Jason-3',
    kind: '海洋觀測',
    text: 'Jason-3，美歐合作的海洋測高衛星，用雷達量海面高度到公分等級，追蹤海平面上升、聖嬰現象和洋流。',
    facts: ['2016 年發射', '約 1,336 km 高'],
  },
  36508: {
    en: 'CryoSat-2',
    name: 'CryoSat-2',
    kind: '地球觀測',
    text: 'CryoSat-2，歐洲太空總署的冰層觀測衛星，用雷達量測極地冰帽和海冰的厚度變化。',
    facts: ['2010 年發射', '約 720 km，接近兩極的軌道'],
  },
  39766: {
    en: 'ALOS-2',
    name: 'ALOS-2（大地 2 號）',
    kind: '地球觀測',
    text: '大地 2 號（ALOS-2），日本 JAXA 的 L 波段雷達衛星，能穿透雲層和植被，用於災害監測、地殼變形和森林調查。',
    facts: ['2014 年發射', '約 628 km 太陽同步軌道'],
  },
  28376: {
    en: 'Aura',
    name: 'Aura',
    kind: '地球觀測',
    text: 'Aura，NASA 地球觀測系統的大氣化學衛星，量測臭氧層、空氣污染和溫室氣體。',
    facts: ['2004 年發射', '約 705 km 太陽同步軌道'],
  },
  38337: {
    en: 'GCOM-W1 (Shizuku)',
    name: 'GCOM-W（雫）',
    kind: '地球觀測',
    text: 'GCOM-W「雫（しずく）」，日本 JAXA 的微波觀測衛星，量測降雨、水氣、海面溫度和海冰，資料也用在颱風分析。',
    facts: ['2012 年發射', '約 700 km 太陽同步軌道'],
  },
};

// 英文模式的介紹：[text, facts]
const EN = {
  25544: ['The International Space Station, built by the US, Russia, Europe, Japan and Canada, has been continuously crewed since 2000. Experiments in biology, materials and medicine run in microgravity, and it is a testbed for long stays in space. It is very bright and often visible to the naked eye after sunset or before sunrise.',
    ['Assembly began in 1998', 'About 400–420 km', 'About 92 minutes per orbit']],
  48274: ["Tianhe, the core module of China's Tiangong space station: its control center and the crew's main living space. The station took its T shape in 2022 when the Wentian and Mengtian lab modules docked; three astronauts usually live aboard in rotation.",
    ['Launched 2021', 'About 380–400 km', 'China Manned Space']],
  20580: ['The Hubble Space Telescope (HST), a NASA–ESA project. Its 2.4 m mirror observes visible, ultraviolet and near-infrared light above the atmosphere; it took famous deep-field images and helped measure how fast the universe expands. One of the best-known scientific instruments ever.',
    ['Launched 1990', 'About 500 km (slowly dropping)', 'Serviced by astronauts 5 times']],
  42920: ["FORMOSAT-5, the first optical remote-sensing satellite built in-house by Taiwan's Space Agency. From a sun-synchronous orbit it passes over Taiwan at the same time each day, imaging land, disasters, farming and environmental change.",
    ['Launched 2017', 'About 720 km sun-synchronous', '2 m panchromatic, 4 m color']],
  43013: ["NOAA-20 (JPSS-1), a US polar-orbiting weather satellite. It circles Earth about 14 times a day and covers the globe twice daily, measuring temperature, humidity, clouds, sea ice and fires: a key input to numerical weather forecasts.",
    ['Launched 2017', 'About 825 km sun-synchronous', 'Main instruments VIIRS, ATMS']],
  54234: ['NOAA-21 (JPSS-2), the successor to NOAA-20. Another polar-orbiting weather satellite, half an orbit apart from NOAA-20 in the same orbit, so global coverage is denser.',
    ['Launched 2022', 'About 825 km sun-synchronous']],
  41836: ["Himawari-9, the Japan Meteorological Agency's geostationary weather satellite, parked over the equator at 140.7°E. Every 10 minutes it images the hemisphere from East Asia to Australia. This page's satellite cloud layer is its infrared imagery.",
    ['Launched 2016, primary since 2022', 'About 35,786 km geostationary']],
  40267: ['Himawari-8, the Japan Meteorological Agency geostationary weather satellite that imaged East Asia from 2015 to 2022. Now the backup for Himawari-9.',
    ['Launched 2014', 'Near 140.7°E']],
  25994: ["Terra, the flagship of NASA's Earth Observing System, crossing the equator in the morning. MODIS and other instruments have recorded land, clouds, aerosols, vegetation and fires since 2000.",
    ['Launched 1999', 'About 700 km sun-synchronous']],
  27424: ["Aqua, a NASA Earth observation satellite paired with Terra, crossing the equator in the afternoon. It studies Earth's water cycle: sea temperature, water vapor, clouds, rain, ice and snow.",
    ['Launched 2002', 'About 700 km sun-synchronous']],
  39084: ['Landsat 8, a USGS–NASA land imaging satellite continuing the Landsat series begun in 1972, recording long-term change in land use, forests, farms and cities.',
    ['Launched 2013', 'About 705 km sun-synchronous', '30 m resolution']],
  49260: ['Landsat 9, paired with Landsat 8: together they image all of the world\'s land every 8 days.',
    ['Launched 2021', 'About 705 km sun-synchronous']],
  40697: ["Sentinel-2A, a multispectral optical satellite of the EU's Copernicus program, imaging land and coasts to monitor vegetation, crops and disasters. The high-resolution imagery when you zoom in on Taiwan is a Sentinel-2 mosaic.",
    ['Launched 2015', 'About 786 km sun-synchronous', '10 m resolution']],
  42063: ['Sentinel-2B, half an orbit apart from 2A in the same orbit; together they image all land every 5 days. The high-resolution imagery when you zoom in on Taiwan is a Sentinel-2 mosaic.',
    ['Launched 2017', 'About 786 km sun-synchronous', '10 m resolution']],
  33591: ['NOAA-19, the last of the US POES polar-orbiting weather satellites, now years past its design life; the JPSS series (NOAA-20, 21) has taken over.',
    ['Launched 2009', 'About 850 km sun-synchronous']],
  40069: ['Meteor-M 2, a Russian polar-orbiting weather satellite observing clouds, sea surface temperature, ice and snow.',
    ['Launched 2014', 'About 830 km sun-synchronous']],
  37849: ["Suomi NPP, a NASA–NOAA polar orbiter, originally the JPSS pathfinder. It now joins NOAA-20 and 21 in global weather and climate observation; many night-lights images come from its VIIRS.",
    ['Launched 2011', 'About 830 km sun-synchronous']],
  38771: ['MetOp-B, a EUMETSAT polar-orbiting weather satellite. It crosses the equator in the morning, complementing the US afternoon satellites, and measures atmospheric temperature, humidity and ocean winds.',
    ['Launched 2012', 'About 820 km sun-synchronous']],
  43689: ['MetOp-C, the third MetOp, in the same orbit as MetOp-B for denser European polar coverage.',
    ['Launched 2018', 'About 820 km sun-synchronous']],
  39634: ["Sentinel-1A, a synthetic aperture radar satellite of the EU's Copernicus program. Radar sees through cloud and darkness; it monitors land subsidence, earthquake deformation, floods, sea ice and ships.",
    ['Launched 2014', 'About 693 km sun-synchronous', 'C-band radar']],
  41240: ['Jason-3, a US–European ocean altimetry satellite. Its radar measures sea surface height to the centimeter, tracking sea-level rise, El Niño and ocean currents.',
    ['Launched 2016', 'About 1,336 km']],
  36508: ['CryoSat-2, an ESA ice mission whose radar measures changes in the thickness of polar ice sheets and sea ice.',
    ['Launched 2010', 'About 720 km, near-polar orbit']],
  39766: ['ALOS-2 (Daichi-2), a JAXA L-band radar satellite that sees through clouds and vegetation, used for disaster monitoring, crustal deformation and forest surveys.',
    ['Launched 2014', 'About 628 km sun-synchronous']],
  28376: ["Aura, the atmospheric chemistry satellite of NASA's Earth Observing System, measuring the ozone layer, air pollution and greenhouse gases.",
    ['Launched 2004', 'About 705 km sun-synchronous']],
  38337: ['GCOM-W "Shizuku", a JAXA microwave satellite measuring rain, water vapor, sea surface temperature and sea ice; its data are also used to analyze typhoons.',
    ['Launched 2012', 'About 700 km sun-synchronous']],
};

const KIND_EN = {
  '太空站': 'Space station', '太空望遠鏡': 'Space telescope', '地球觀測': 'Earth observation', '氣象': 'Weather',
  '氣象（同步）': 'Weather (GEO)', '海洋觀測': 'Ocean observation', '通訊': 'Communications', '導航': 'Navigation',
  '貨運飛船': 'Cargo spacecraft', '載人飛船': 'Crewed spacecraft', '飛船': 'Spacecraft', '火箭殘骸': 'Rocket body', '太空碎片': 'Debris',
};
const kindOf = (k) => (isEn ? KIND_EN[k] || k : k);

// 「加入」下拉選單用：有寫好介紹的衛星，依類別、名稱排序
// en：英文名稱（選單和剛加入、還沒拿到 N2YO 名稱時顯示）；name：中文名稱（只用來搜尋）
export const CATALOG = Object.entries(BY_ID)
  .map(([id, v]) => ({ id: Number(id), en: v.en, name: v.name, kind: kindOf(v.kind) }))
  .sort((a, b) => a.kind.localeCompare(b.kind, 'zh-TW') || a.en.localeCompare(b.en, 'en'));

// 剛加入、N2YO 名稱還沒回來時用的名稱：有寫好的用英文名稱，沒有的才用編號
export const initialName = (id) => BY_ID[id]?.en || `#${id}`;

// 依名稱判斷（名稱來自 N2YO，大寫英文）
const BY_NAME = [
  [/STARLINK/, '通訊', 'SpaceX 的星鏈（Starlink）衛星，上萬顆低軌衛星組成的網路，提供全球衛星上網。剛發射時常排成一串「衛星列車」。', 'SpaceX Starlink satellites: a network of more than ten thousand low-orbit satellites providing satellite internet worldwide. Freshly launched ones often line up in a "satellite train".'],
  [/ONEWEB/, '通訊', 'OneWeb（Eutelsat）的低軌通訊衛星，約 1,200 km 高，提供衛星網路服務。', 'OneWeb (Eutelsat) low-orbit communications satellites at about 1,200 km, providing satellite internet.'],
  [/IRIDIUM/, '通訊', '銥（Iridium）衛星，66 顆低軌衛星組成的全球衛星電話和數據網路，兩極也收得到訊號。', 'Iridium: 66 low-orbit satellites forming a global satellite phone and data network that works even at the poles.'],
  [/NAVSTAR|GPS/, '導航', '美國 GPS 全球定位系統的衛星，約 20,200 km 高的中地球軌道，手機、車用導航都靠它們定位。', 'A US GPS satellite in medium Earth orbit at about 20,200 km; phones and car navigation rely on them.'],
  [/GLONASS/, '導航', '俄羅斯 GLONASS 全球導航衛星系統的衛星，約 19,100 km 高。', 'A satellite of Russia\'s GLONASS navigation system, at about 19,100 km.'],
  [/GALILEO|GSAT0/, '導航', '歐盟伽利略（Galileo）全球導航衛星系統的衛星，約 23,200 km 高。', 'A satellite of the EU\'s Galileo navigation system, at about 23,200 km.'],
  [/BEIDOU/, '導航', '中國北斗全球導航衛星系統的衛星，有中地球軌道和地球同步軌道兩種。', 'A satellite of China\'s BeiDou navigation system, in medium Earth orbit or geosynchronous orbit.'],
  [/QZS|MICHIBIKI/, '導航', '日本準天頂衛星系統（引路號），補強 GPS 在東亞、大洋洲的定位精度，台灣也收得到。', 'Japan\'s Quasi-Zenith Satellite System (Michibiki), improving GPS accuracy over East Asia and Oceania; receivable in Taiwan too.'],
  [/HIMAWARI/, '氣象（同步）', '日本向日葵靜止氣象衛星，固定在赤道上空拍攝東亞到澳洲的雲圖。', 'A Japanese Himawari geostationary weather satellite, imaging clouds from East Asia to Australia from above the equator.'],
  [/FENGYUN|^FY-/, '氣象', '中國風雲系列氣象衛星，有繞極和靜止兩種。', 'A Chinese Fengyun weather satellite (polar-orbiting or geostationary).'],
  [/GOES/, '氣象（同步）', '美國 GOES 靜止氣象衛星，負責美洲的雲圖和颱風（颶風）監測，台灣看不到。', 'A US GOES geostationary weather satellite covering the Americas\' clouds and hurricanes; not visible from Taiwan.'],
  [/NOAA/, '氣象', '美國海洋暨大氣總署（NOAA）的繞極氣象衛星，提供全球雲、溫度、濕度觀測。', 'A NOAA polar-orbiting weather satellite providing global cloud, temperature and humidity data.'],
  [/METEOR/, '氣象', '俄羅斯流星系列繞極氣象衛星。', 'A Russian Meteor polar-orbiting weather satellite.'],
  [/METOP/, '氣象', '歐洲氣象衛星組織（EUMETSAT）的 MetOp 繞極氣象衛星，上午經過赤道，和美國的下午星互補。', 'A EUMETSAT MetOp polar-orbiting weather satellite, crossing the equator in the morning to complement the US afternoon satellites.'],
  [/SENTINEL/, '地球觀測', '歐盟哥白尼計畫的哨兵（Sentinel）衛星，監測陸地、海洋、大氣等環境變化，資料免費公開。', 'A Sentinel satellite of the EU\'s Copernicus program, monitoring land, ocean and atmosphere; the data are free and open.'],
  [/LANDSAT/, '地球觀測', '美國 Landsat 陸地衛星系列，從 1972 年開始記錄地球陸地的變化。', 'A US Landsat land imaging satellite; the series has recorded Earth\'s land surface since 1972.'],
  [/FORMOSAT[- ]?7|COSMIC[- ]?2/, '氣象', '福衛七號（FORMOSAT-7 / COSMIC-2），台美合作的 6 顆衛星，接收穿過大氣層的 GPS 訊號，推算大氣溫度、濕度，改善颱風和天氣預報。', 'FORMOSAT-7 / COSMIC-2: six Taiwan–US satellites that track GPS signals passing through the atmosphere to derive temperature and humidity, improving typhoon and weather forecasts.'],
  [/FORMOSAT/, '地球觀測', '台灣國家太空中心的福爾摩沙衛星系列。', 'A satellite of Taiwan\'s FORMOSAT series (Taiwan Space Agency).'],
  [/TIANZHOU/, '貨運飛船', '中國天舟貨運飛船，替天宮太空站運送補給、燃料和實驗器材。', 'A Chinese Tianzhou cargo spacecraft delivering supplies, fuel and equipment to Tiangong.'],
  [/SHENZHOU/, '載人飛船', '中國神舟載人飛船，載運太空人往返天宮太空站。', 'A Chinese Shenzhou crewed spacecraft carrying astronauts to and from Tiangong.'],
  [/DRAGON/, '飛船', 'SpaceX 龍飛船（Dragon），載運太空人或貨物往返國際太空站。', 'A SpaceX Dragon spacecraft carrying crew or cargo to and from the ISS.'],
  [/PROGRESS/, '貨運飛船', '俄羅斯進步號貨運飛船，替國際太空站運送補給和燃料，也幫太空站抬升軌道。', 'A Russian Progress cargo spacecraft supplying the ISS with cargo and fuel; it also boosts the station\'s orbit.'],
  [/SOYUZ/, '載人飛船', '俄羅斯聯盟號載人飛船，載運太空人往返國際太空站。', 'A Russian Soyuz crewed spacecraft carrying astronauts to and from the ISS.'],
  [/CYGNUS/, '貨運飛船', '美國天鵝座（Cygnus）貨運飛船，替國際太空站運送補給。', 'A US Cygnus cargo spacecraft delivering supplies to the ISS.'],
  [/\bR\/B\b|ROCKET BODY/, '火箭殘骸', '火箭上面級的殘骸，把衛星送上軌道後留在太空，慢慢因大氣阻力下降、最後重返大氣層燒毀。', 'A spent rocket upper stage left in orbit after delivering a satellite; drag slowly lowers it until it burns up on reentry.'],
  [/\bDEB\b|DEBRIS/, '太空碎片', '太空碎片：衛星或火箭解體、碰撞留下的碎片。', 'Space debris: fragments from satellites or rockets that broke up or collided.'],
];

// 依軌道判斷（沒有其他資料時）
function orbitText(s) {
  const alt = s.state?.alt;
  const periodMin = s.satrec?.no ? (2 * Math.PI) / s.satrec.no : null;
  if (periodMin && periodMin > 1300 && periodMin < 1580) {
    return isEn ? 'In geosynchronous orbit (about 35,786 km): one orbit takes exactly a day, so it seems almost fixed in the sky. Usually a communications, weather or navigation satellite.'
      : '在地球同步軌道（約 35,786 km），繞一圈剛好一天，從地面看幾乎停在天上不動，通常是通訊、氣象或導航衛星。';
  }
  if (alt === undefined) return '';
  const km = Math.round(alt).toLocaleString('en-US');
  if (alt < 2000) return isEn ? `In low Earth orbit (about ${km} km), circling Earth every 1.5–2 hours; typically Earth observation, communications or science satellites.`
    : `在低地球軌道（約 ${km} km），繞地球一圈約 1.5–2 小時，常見的是地球觀測、通訊和科學衛星。`;
  if (alt < 30000) return isEn ? `In medium Earth orbit (about ${km} km), typical of navigation satellites like GPS.` : `在中地球軌道（約 ${km} km），常見的是 GPS 這類導航衛星。`;
  return isEn ? `In high orbit (about ${km} km).` : `在高軌道（約 ${km} km）。`;
}

// s：app.js 的衛星物件（id、name、state、satrec）；下拉選單只給 { id }
export function satInfo(s) {
  const known = BY_ID[s.id];
  if (known) {
    const en = isEn && EN[s.id];
    return { ...known, kind: kindOf(known.kind), text: en ? en[0] : known.text, facts: en ? en[1] : known.facts, title: s.name || known.en };
  }
  const name = String(s.name || '').toUpperCase();
  for (const [re, kind, text, textEn] of BY_NAME) {
    if (re.test(name)) return { kind: kindOf(kind), text: isEn ? textEn : text, facts: [], title: s.name };
  }
  const text = orbitText(s);
  return { kind: '', text: isEn ? `No description for this satellite yet. ${text}` : `目前沒有這顆衛星的介紹。${text}`, facts: [], title: s.name };
}
