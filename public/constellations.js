// 星座連線（public/constellations.json，由 d3-celestial 的資料轉檔，BSD-3）：全天 88 星座。
// - 線畫在星空 Group 裡（starfield.js 的 makeStarSky 會呼叫 addConstellations），所以地球、月球、太陽系、仰望都看得到，
//   座標和星表一樣是赤道座標（+X 春分點、+Y 北極、−Z 赤經 90°），半徑 1。
// - 黃道 12 星座（和月份有關的星座）用霓虹效果：寬的半透明光暈 + 細的亮線，每個星座一個顏色，亮度會呼吸、偶爾閃一下。
// - 開關 setConstellations(on) 是模組層級，所有星空一起開關（之後才建的也套用）。
// - 名稱標籤和 hover 說明由 app.js 做（用 constellationLabels() 取得每個星座中心的方向）。
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const DEG = Math.PI / 180;
const R = 0.995; // 比星星（半徑 1）近一點點

// 黃道 12 星座：占星的日期（太陽星座）、個性特質（占星的說法，不是科學）、霓虹顏色
export const ZODIAC = {
  Ari: { sign: '牡羊座', dates: '3/21–4/19', hue: 0.0,
    traits: '熱情、勇敢、行動力強、直率，有時急躁衝動',
    text: '希臘神話裡背著金羊毛的公羊。最亮的星是婁宿三（Hamal）。' },
  Tau: { sign: '金牛座', dates: '4/20–5/20', hue: 0.07,
    traits: '穩重、務實、有耐心、重視享受，有時固執',
    text: '宙斯化身的白牛。牛眼是橘紅色的畢宿五（Aldebaran），牛肩上有肉眼可見的昴宿星團（七姊妹）。' },
  Gem: { sign: '雙子座', dates: '5/21–6/21', hue: 0.14,
    traits: '聰明、好奇、口才好、多才多藝，有時善變',
    text: '卡斯托和波魯克斯兩兄弟，頭部是並排的兩顆亮星北河二、北河三。冬季夜空最好看。' },
  Cnc: { sign: '巨蟹座', dates: '6/22–7/22', hue: 0.22,
    traits: '顧家、體貼、重感情、保護欲強，有時敏感',
    text: '被海克力士踩扁的螃蟹，星星都很暗，中間有一團蜂巢星團（M44），郊外肉眼看得到。' },
  Leo: { sign: '獅子座', dates: '7/23–8/22', hue: 0.3,
    traits: '自信、大方、有領導力、熱情，有時愛面子',
    text: '被海克力士打敗的尼米亞獅子，頭部像反寫的問號，心臟是軒轅十四（Regulus）。春季星空的代表，每年 11 月有獅子座流星雨。' },
  Vir: { sign: '處女座', dates: '8/23–9/22', hue: 0.38,
    traits: '細心、勤奮、追求完美、分析力強，有時挑剔',
    text: '手拿麥穗的豐收女神，麥穗是藍白色的角宿一（Spica）。黃道上最大的星座，裡面有上千個星系（室女座星系團）。' },
  Lib: { sign: '天秤座', dates: '9/23–10/23', hue: 0.46,
    traits: '優雅、公正、重視和諧、善交際，有時猶豫不決',
    text: '正義女神手上的天秤，是黃道 12 星座裡唯一不是人或動物的。古時候是天蠍座的兩隻螯。' },
  Sco: { sign: '天蠍座', dates: '10/24–11/22', hue: 0.54,
    traits: '專注、神祕、意志堅強、重情義，有時佔有欲強',
    text: '刺死獵戶奧利安的蠍子，所以兩個星座永遠不會同時出現在天上。心臟是紅色超巨星心宿二（Antares）。夏季南方天空最明顯的星座。' },
  Sgr: { sign: '射手座', dates: '11/23–12/21', hue: 0.62,
    traits: '樂觀、愛自由、愛冒險、坦率，有時粗心',
    text: '拉弓的半人馬（天文上叫人馬座），裡面有像茶壺的星群和中國的南斗六星。銀河系的中心就在這個方向，銀河在這裡最亮。' },
  Cap: { sign: '摩羯座', dates: '12/22–1/19', hue: 0.7,
    traits: '踏實、有責任感、有毅力、目標明確，有時嚴肅',
    text: '羊頭魚尾的海山羊，傳說是牧神潘恩跳進河裡變身到一半。星星不亮，形狀像一個大三角形。' },
  Aqr: { sign: '水瓶座', dates: '1/20–2/18', hue: 0.78,
    traits: '獨立、創新、理想主義、博愛，有時疏離',
    text: '替眾神倒酒的少年甘尼米德（天文上叫寶瓶座）。每年 5 月有寶瓶座 η 流星雨，是哈雷彗星留下的碎屑。' },
  Psc: { sign: '雙魚座', dates: '2/19–3/20', hue: 0.88,
    traits: '浪漫、溫柔、富同情心、想像力豐富，有時逃避現實',
    text: '愛神阿芙蘿黛蒂和兒子為了躲怪獸變成兩條魚，用繩子綁在一起。春分點現在就在雙魚座。' },
};

// 其他有名的星座的簡介（沒寫的只顯示名稱）
export const CONST_TEXT = {
  Ori: '冬季星空的代表：獵人奧利安。腰帶是一排三顆星（參宿），左上的紅色超巨星參宿四、右下的藍白色參宿七；劍的位置有肉眼看得到的獵戶座大星雲。',
  UMa: '北斗七星就在大熊的背和尾巴。勺口兩顆星連線往外延伸約 5 倍就是北極星。',
  UMi: '小熊尾巴末端就是北極星（勾陳一），幾乎正對地球自轉軸的北極，整晚都在正北方不動。在台灣看高度約 23°–25°（等於緯度）。',
  Cas: '王后卡西歐佩亞，五顆亮星排成 W（或 M）形，和北斗七星在北極星兩側，常用來找北極星。',
  Cyg: '展翅的天鵝，也叫北十字。尾巴的天津四和天琴座的織女星、天鷹座的牛郎星組成「夏季大三角」。',
  Lyr: '奧菲斯的七弦琴。最亮的星是織女星（Vega），全天第五亮，夏季大三角之一。',
  Aql: '宙斯的老鷹。最亮的星是牛郎星（河鼓二，Altair），隔著銀河和織女星相望，夏季大三角之一。',
  Cru: '南十字座，全天最小的星座，南半球的國旗常畫它。台灣在春夏晚上、南方低空（墾丁、恆春最清楚）看得到。',
  CMa: '獵人的大狗。狗嘴的天狼星（Sirius）是全天最亮的恆星，只有 8.6 光年遠。',
  CMi: '獵人的小狗。南河三（Procyon）和天狼星、參宿四組成「冬季大三角」。',
  Cen: '半人馬座：南門二（半人馬座 α）是離太陽最近的恆星系統，約 4.4 光年；比鄰星也在這裡。台灣只看得到北半部。',
  Car: '船底座：老人星（Canopus）是全天第二亮的恆星。台灣冬季南方地平線附近看得到，傳說看到會長壽。',
  Per: '英雄柏修斯，手上拿著梅杜莎的頭（大陵五，會變暗的食變星）。每年 8 月中有英仙座流星雨，是三大流星雨之一。',
  And: '公主安朵美達，旁邊有肉眼看得到最遠的天體：仙女座星系（M31），約 250 萬光年。',
  Peg: '天馬佩加索斯，身體是四顆星組成的「秋季四邊形」，秋季星空的路標。',
  Boo: '牧夫座：大角星（Arcturus）是北天最亮的恆星，橘色。沿北斗七星的勺柄弧線延伸就找得到。',
  Aur: '御夫座：五車二（Capella）是全天第六亮的恆星，冬季頭頂附近的黃色亮星。',
  Oph: '蛇夫座：手抓巨蛇的醫神。太陽每年 11/29–12/17 會經過這裡，所以天文上黃道經過 13 個星座，但占星不算它。',
  Dra: '天龍座：繞著北極星蜿蜒。約 4800 年前古埃及時代的北極星是天龍座的右樞。',
};

// 英文模式：黃道星座 [sign, traits, text]、其他星座簡介
export const ZODIAC_EN = {
  Ari: ['Aries', 'passionate, brave, energetic, direct; sometimes impatient and impulsive',
    'The ram with the golden fleece of Greek myth. Its brightest star is Hamal.'],
  Tau: ['Taurus', 'steady, practical, patient, loves comfort; sometimes stubborn',
    "Zeus in the form of a white bull. The bull's eye is orange-red Aldebaran; on its shoulder is the naked-eye Pleiades (Seven Sisters) cluster."],
  Gem: ['Gemini', 'clever, curious, eloquent, versatile; sometimes fickle',
    'The twins Castor and Pollux, whose heads are the two bright stars side by side. Best in the winter night sky.'],
  Cnc: ['Cancer', 'home-loving, caring, affectionate, protective; sometimes oversensitive',
    'The crab crushed by Heracles. Its stars are faint; in the middle is the Beehive Cluster (M44), visible to the naked eye from dark sites.'],
  Leo: ['Leo', 'confident, generous, a natural leader, warm; sometimes proud',
    "The Nemean lion slain by Heracles. Its head looks like a backward question mark, its heart is Regulus. A spring constellation; the Leonid meteor shower peaks in November."],
  Vir: ['Virgo', 'attentive, hard-working, perfectionist, analytical; sometimes critical',
    'The harvest goddess holding an ear of wheat, the blue-white star Spica. The largest zodiac constellation, home to thousands of galaxies (the Virgo Cluster).'],
  Lib: ['Libra', 'graceful, fair, seeks harmony, sociable; sometimes indecisive',
    "The scales of the goddess of justice, the only zodiac sign that isn't a person or animal. In ancient times it was the scorpion's claws."],
  Sco: ['Scorpio', 'focused, mysterious, strong-willed, loyal; sometimes possessive',
    "The scorpion that killed Orion, so the two are never in the sky together. Its heart is the red supergiant Antares. The most striking constellation in the southern summer sky."],
  Sgr: ['Sagittarius', 'optimistic, freedom-loving, adventurous, frank; sometimes careless',
    'The archer centaur, containing the Teapot asterism. The center of the Milky Way lies in this direction, where the Milky Way is brightest.'],
  Cap: ['Capricorn', 'grounded, responsible, persistent, goal-driven; sometimes too serious',
    'The sea-goat, half goat and half fish: legend says the god Pan jumped into a river mid-transformation. Its faint stars form a big triangle.'],
  Aqr: ['Aquarius', 'independent, inventive, idealistic, humanitarian; sometimes aloof',
    "Ganymede, the youth who poured wine for the gods. The Eta Aquariid meteor shower in May is debris from Halley's Comet."],
  Psc: ['Pisces', 'romantic, gentle, compassionate, imaginative; sometimes escapist',
    'Aphrodite and her son turned into two fish tied together with a cord to escape a monster. The March equinox point now lies in Pisces.'],
};

export const CONST_TEXT_EN = {
  Ori: "The emblem of the winter sky: Orion the hunter. His belt is a row of three stars; the red supergiant Betelgeuse is at upper left, blue-white Rigel at lower right; in his sword is the naked-eye Orion Nebula.",
  UMa: "The Big Dipper forms the bear's back and tail. Extend the line through the two stars at the lip of the bowl about 5 times to reach Polaris.",
  UMi: "The tip of the little bear's tail is Polaris, almost exactly at Earth's north celestial pole, so it stays due north all night. From Taiwan it is about 23°–25° high (equal to the latitude).",
  Cas: 'Queen Cassiopeia: five bright stars in a W (or M). She and the Big Dipper sit on opposite sides of Polaris, and both help you find it.',
  Cyg: "The swan with outstretched wings, also called the Northern Cross. Deneb at its tail, Vega in Lyra and Altair in Aquila make the Summer Triangle.",
  Lyr: "Orpheus's lyre. Its brightest star Vega is the fifth brightest in the sky and part of the Summer Triangle.",
  Aql: "Zeus's eagle. Its brightest star Altair faces Vega across the Milky Way (the cowherd and the weaver girl of Chinese legend); part of the Summer Triangle.",
  Cru: 'The Southern Cross, the smallest constellation, shown on several southern flags. From Taiwan it is visible low in the south on spring and summer evenings (best from Kenting).',
  CMa: "The hunter's big dog. Sirius in its mouth is the brightest star in the night sky, only 8.6 light-years away.",
  CMi: "The hunter's little dog. Procyon, Sirius and Betelgeuse form the Winter Triangle.",
  Cen: 'Centaurus: Alpha Centauri is the nearest star system to the Sun, about 4.4 light-years away; Proxima Centauri is here too. Only the northern half is visible from Taiwan.',
  Car: 'Carina: Canopus is the second brightest star in the sky, seen near the southern horizon from Taiwan in winter; legend says seeing it brings long life.',
  Per: "The hero Perseus holding Medusa's head (Algol, an eclipsing variable that dims). The Perseids in mid-August are one of the three major meteor showers.",
  And: 'Princess Andromeda. Beside her is the most distant object visible to the naked eye: the Andromeda Galaxy (M31), about 2.5 million light-years away.',
  Peg: 'Pegasus the winged horse; his body is the Great Square, a signpost of the autumn sky.',
  Boo: "Boötes: orange Arcturus is the brightest star in the northern sky. Follow the arc of the Big Dipper's handle to find it.",
  Aur: 'Auriga: Capella, the sixth brightest star, is the yellow star near the zenith on winter evenings.',
  Oph: 'Ophiuchus, the healer holding a serpent. The Sun passes through it each year from 11/29 to 12/17, so astronomically the ecliptic crosses 13 constellations, though astrology ignores this one.',
  Dra: 'Draco winds around Polaris. About 4,800 years ago, in ancient Egypt, the pole star was Thuban in Draco.',
};

let data = null;
let loading = null;
let on = false;
const groups = new Set();
const lineMats = new Set(); // 要更新 resolution 的 LineMaterial
let plainMat = null, glowMat = null, coreMat = null;
let plainGeo = null, glowGeo = null;

const toVec = (ra, dec, r = R) => [
  r * Math.cos(dec * DEG) * Math.cos(ra * DEG),
  r * Math.sin(dec * DEG),
  -r * Math.cos(dec * DEG) * Math.sin(ra * DEG),
];

function load() {
  loading ??= fetch('constellations.json').then((r) => r.json()).then((d) => {
    data = d.map((c) => ({ ...c, dir: new THREE.Vector3(...toVec(c.c[0], c.c[1], 1)), zodiac: ZODIAC[c.id] || null }));
    build();
    for (const g of groups) attach(g);
  }).catch((err) => console.warn('星座資料讀取失敗', err));
  return loading;
}

function build() {
  const plain = [], zod = [], zodCol = [];
  const color = new THREE.Color();
  for (const c of data) {
    const z = ZODIAC[c.id];
    if (z) color.setHSL(z.hue, 1, 0.6);
    for (const pl of c.l) {
      for (let i = 0; i + 3 < pl.length; i += 2) {
        const seg = [...toVec(pl[i], pl[i + 1]), ...toVec(pl[i + 2], pl[i + 3])];
        if (z) { zod.push(...seg); zodCol.push(color.r, color.g, color.b, color.r, color.g, color.b); } else plain.push(...seg);
      }
    }
  }
  // 一般星座：細的淡藍線（1 像素）
  plainGeo = new THREE.BufferGeometry();
  plainGeo.setAttribute('position', new THREE.Float32BufferAttribute(plain, 3));
  plainMat = new THREE.LineBasicMaterial({ color: 0x6f9fd8, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending });
  // 黃道星座：霓虹（寬光暈 + 細亮線，像素寬度用 LineMaterial）
  glowGeo = new LineSegmentsGeometry();
  glowGeo.setPositions(zod);
  glowGeo.setColors(zodCol);
  const mat = (linewidth, opacity) => {
    const m = new LineMaterial({ vertexColors: true, linewidth, transparent: true, opacity, depthWrite: false });
    m.blending = THREE.AdditiveBlending;
    m.resolution.set(window.innerWidth, window.innerHeight);
    lineMats.add(m);
    return m;
  };
  glowMat = mat(9, 0.3);
  coreMat = mat(2.2, 1);
}

function attach(group) {
  if (!data || group.userData.constellations) return;
  const g = new THREE.Group();
  g.name = 'constellations';
  g.add(new THREE.LineSegments(plainGeo, plainMat));
  const glow = new LineSegments2(glowGeo, glowMat);
  const core = new LineSegments2(glowGeo, coreMat);
  glow.frustumCulled = core.frustumCulled = false;
  g.add(glow, core);
  g.renderOrder = 1;
  g.visible = on;
  group.add(group.userData.constellations = g);
}

// starfield.js 的 makeStarSky 呼叫
export function addConstellations(group) {
  groups.add(group);
  if (data) attach(group); else if (on) load();
}

export function setConstellations(v) {
  on = v;
  if (on && !data) load();
  for (const g of groups) if (g.userData.constellations) g.userData.constellations.visible = on;
}
export const constellationsOn = () => on;

// 每幀呼叫一次：霓虹呼吸、偶爾閃爍；w、h = 畫布 CSS 像素（LineMaterial 的線寬換算用）
let flickerUntil = 0;
export function updateConstellations(timeSec, w, h) {
  if (!on || !glowMat) return;
  for (const m of lineMats) if (m.resolution.x !== w || m.resolution.y !== h) m.resolution.set(w, h);
  const breathe = 0.5 + 0.5 * Math.sin(timeSec * 1.6);
  if (timeSec > flickerUntil + 4 && Math.random() < 0.004) flickerUntil = timeSec + 0.18; // 霓虹燈管偶爾閃一下
  const flick = timeSec < flickerUntil ? (Math.sin(timeSec * 90) > 0 ? 0.35 : 1) : 1;
  glowMat.opacity = (0.18 + 0.22 * breathe) * flick;
  coreMat.opacity = (0.75 + 0.25 * breathe) * flick;
}

// 白天（地面仰望的天空亮度 glow 0–1）時把線調淡
export function setConstellationGlow(group, glow) {
  const g = group.userData.constellations;
  if (g) g.visible = on && glow < 0.9;
}

// 名稱標籤用：每個星座中心在「星空 Group 本地座標」的方向（單位向量）和資料
export function constellationLabels() {
  return data || [];
}
