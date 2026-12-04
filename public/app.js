import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { makeSatModel, modelKind, setModelLit, disposeModel } from './models.js';
import { StarlinkLayer } from './starlink.js';
import { CloudLayer, FORECAST_MAX_HOURS } from './clouds.js';
import { WeatherLayer } from './weather.js';
import { makeStarSky, setSkyBrightness, setMilkyWay } from './starfield.js';
import { setConstellations, updateConstellations, constellationLabels, CONST_TEXT, CONST_TEXT_EN, ZODIAC_EN } from './constellations.js';
import { SkyView, SITES } from './sky-view.js';
import { BODIES } from './bodies.js';
import { satInfo, CATALOG, initialName } from './sat-info.js';
import { makeTail, setTailPoints, disposeTail, tailResolution, TAIL_POINTS } from './tail.js';
import { SunMoon, phaseName } from './sun-moon.js';
const phaseNameEn = (e) => (e < 12 || e > 348 ? 'New moon' : e < 80 ? 'Waxing crescent' : e < 100 ? 'First quarter' : e < 168 ? 'Waxing gibbous'
  : e < 192 ? 'Full moon' : e < 260 ? 'Waning gibbous' : e < 280 ? 'Last quarter' : 'Waning crescent');
import { TaiwanTiles } from './taiwan-tiles.js';
import { PhotoTiles, PHOTO_CREDIT, PHOTO_CREDIT_URL } from './photo-tiles.js';
import { SolarSystem } from './solar-system.js';
import { Meteors, ImpactFlashes, activeShowers, raDecDir } from './meteors.js';
import { COMETS, cometPosition, cometActivity, tailLengthAu, CometVisual } from './comets.js';
import { PLANETS, planetPosition } from './planets.js';
import { Storm } from './storm.js';
import { SkyFx } from './sky-fx.js';
import { FlyClouds } from './fly-clouds.js';
import { StormAudio } from './storm-audio.js';
import { Geomag, Aurora, dipoleAxes, DIPOLE_NORTH, magLatitude, ovalMidnightLat, OVAL_LAT0, OVAL_PER_KP } from './geomag.js';
import { LunarView, LUNAR_INFO } from './lunar.js';
import { L, isEn, applyStatic, wireLangButtons } from './i18n.js';

const sgp4 = window.satellite;

const TEX = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r170/examples/textures/planets';
const EARTH_KM = 6371;
const DEG = Math.PI / 180;
const DEFAULT_IDS = [25544, 48274, 20580, 42920, 43013, 41836];
const MAX_SATS = 20; // 20 × ~17 requests/h stays well under N2YO's 1000/h
const PATH_POINTS = 240;
const COLORS = ['#ffd166', '#6ec6ff', '#ff8fab', '#7ae582', '#c8a2ff', '#ffa45c', '#5eead4', '#f9a8d4', '#a3e635', '#93c5fd'];
const STORE_KEY = 'tracked-satellites';

// Scene frame: Earth radius = 1, fixed to the ground (+X = 0°E, +Y = north,
// -Z = 90°E), so API lat/lng map directly and Taiwan never moves.
function geoToVec(lat, lng, altKm, out = new THREE.Vector3()) {
  const r = 1 + altKm / EARTH_KM;
  const phi = lat * DEG, lam = lng * DEG;
  return out.set(r * Math.cos(phi) * Math.cos(lam), r * Math.sin(phi), -r * Math.cos(phi) * Math.sin(lam));
}

function subsolarPoint(ms) {
  const d = ms / 86400000 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * DEG;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const e = (23.439 - 0.00000036 * d) * DEG;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / DEG;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)) / DEG;
  const gmst = 280.46061837 + 360.98564736629 * d;
  return { lat: dec, lng: ra - gmst };
}

// Simulation clock. null = live: real time, positions from N2YO samples.
// While simulating, positions come from SGP4 on the TLE instead, so running
// at up to 200× costs no extra API requests.
let sim = null;
function clockMs() {
  return sim ? sim.fromSim + (Date.now() - sim.fromReal) * sim.speed : Date.now();
}

const $ = (id) => document.getElementById(id);
// 顯示語言（i18n.js）：先把 index.html 的固定文字換掉，再接上側欄的語言按鈕
applyStatic();
wireLangButtons();
const canvas = $('scene');
const labelsEl = $('labels');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x03050b);
const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 400);
const controls = new OrbitControls(camera, canvas);
controls.enablePan = false;
// 按住滾輪拖曳 = 整個畫面平移（見下面的 panView），OrbitControls 不處理中鍵；滾動滾輪仍然是縮放
controls.mouseButtons.MIDDLE = null;
controls.enableDamping = true;
controls.minDistance = 1.2;
controls.maxDistance = 170; // 約 108 萬公里：看得到整個月球軌道（約 60 個地球半徑）
// 台灣附近可以拉近到離地 CLOSE_MIN_KM（有高解析圖塊），其他地方維持 FAR_MIN_KM；
// 中間依相機離台灣多遠（度）漸變，所以轉離台灣時相機會慢慢升高
const CLOSE_MIN_KM = 0.3, FAR_MIN_KM = 1274; // 0.3 km：國土測繪中心航照看得到房子
const CLOSE_ZONE_DEG = 4, FAR_ZONE_DEG = 12;

function placeholder(r, g, b) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}
const earthUniforms = {
  dayMap: { value: placeholder(22, 48, 84) },
  nightMap: { value: placeholder(0, 0, 0) },
  sunDir: { value: new THREE.Vector3(1, 0, 0) },
  boost: { value: 0 }, // 光影增強（setShadeBoost），地球、台灣圖塊、航照共用
};
const loader = new THREE.TextureLoader();
loader.setCrossOrigin('anonymous');
function loadInto(uniform, url) {
  loader.load(url, (tex) => {
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    uniform.value = tex;
  }, undefined, () => console.warn(`無法載入地球貼圖 ${url}`));
}
// 日間：NASA Blue Marble Next Generation（2004 年 11 月，含海底地形），5400×2700，放在本機
loadInto(earthUniforms.dayMap, 'textures/earth_bluemarble_5400.jpg');
loadInto(earthUniforms.nightMap, `${TEX}/earth_lights_2048.png`);

// 日夜光影，地球和台灣高解析圖塊共用
const EARTH_SHADE = `
  uniform float boost;
  vec3 shade(vec3 dayRgb, vec3 nightRgb, vec3 n) {
    float d = dot(n, sunDir);
    vec3 day = dayRgb * (0.3 + 0.85 * max(d, 0.0));
    vec3 night = dayRgb * 0.13 + nightRgb;
    vec3 soft = mix(night, day, smoothstep(-0.1, 0.12, d));
    // 光影增強：亮面更亮、暗面更暗，晨昏線變窄並帶一點夕陽的橘紅
    vec3 tint = mix(vec3(1.0, 0.62, 0.38), vec3(1.0), smoothstep(0.0, 0.22, d));
    vec3 dayB = dayRgb * (0.05 + 1.25 * pow(max(d, 0.0), 0.7)) * tint;
    vec3 nightB = dayRgb * 0.03 + nightRgb * 1.3;
    vec3 strong = mix(nightB, dayB, smoothstep(-0.03, 0.05, d));
    return mix(soft, strong, boost);
  }`;

const earth = new THREE.Mesh(
  new THREE.SphereGeometry(1, 256, 192), // 拉近到幾十公里高時，地平線才不會看出多邊形
  new THREE.ShaderMaterial({
    uniforms: earthUniforms,
    vertexShader: `
      varying vec2 vUv; varying vec3 vN;
      void main() { vUv = uv; vN = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform sampler2D dayMap, nightMap; uniform vec3 sunDir;
      varying vec2 vUv; varying vec3 vN;
      ${EARTH_SHADE}
      void main() {
        gl_FragColor = vec4(shade(texture2D(dayMap, vUv).rgb, texture2D(nightMap, vUv).rgb, normalize(vN)), 1.0);
      }`,
  }),
);
scene.add(earth);

const atmosphere = new THREE.Mesh(
  new THREE.SphereGeometry(1.06, 96, 64),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 vN; void main() { vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec3 vN; void main() { float i = pow(clamp(-vN.z / 0.33, 0.0, 1.0), 2.5); gl_FragColor = vec4(0.35, 0.62, 1.0, i * 0.75); }`,
  }),
);
scene.add(atmosphere);

// 擬真星空（starfield.js）：真實星表＋銀河，赤道座標，frame() 每幀 rotation.y = −GMST（地球固定座標裡星空繞地軸轉）
const stars = makeStarSky('textures');
scene.add(stars);
// 仰望時地平線以下的地面（擋住地平線下的星星），frame() 跟著鏡頭
const ground = new THREE.Mesh(
  new THREE.SphereGeometry(1, 48, 12, 0, Math.PI * 2, Math.PI / 2 + 0.004, Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x0a0c10, side: THREE.BackSide }),
);
ground.visible = false;
scene.add(ground);
// 仰望時的天空（取代單色背景）：依太陽仰角由黑變藍，地平線比天頂亮；曙暮光時太陽那側地平線有橘紅光暈。
// 顏色直接寫 sRGB 值（ShaderMaterial 不做色彩空間轉換）；不寫、不測深度，renderOrder 最先，星星、太陽月亮照常畫在上面
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(1, 64, 32),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { up: { value: new THREE.Vector3(0, 1, 0) }, sunDir: { value: new THREE.Vector3(1, 0, 0) }, sunEl: { value: -90 } },
    vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 up, sunDir; uniform float sunEl; varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = max(dot(d, up), 0.0);                       // 仰角的 sin
        // 天空亮度：太陽 −12° 以下全黑，往上平方漸亮（−5° 時只有 1 成多，真實的曙暮光還很暗）
        float b = smoothstep(-12.0, 6.0, sunEl); b *= b;
        vec3 night = vec3(0.012, 0.02, 0.043);
        vec3 zen = mix(night, vec3(0.23, 0.44, 0.75), b);
        vec3 hor = mix(night, vec3(0.62, 0.77, 0.92), b);
        vec3 col = mix(zen, hor, pow(1.0 - h, 3.0));
        // 曙暮光光暈：太陽在 −14°～+8° 之間，太陽方位那側、貼近地平線最亮，越接近日出顏色越黃
        float cs = dot(d, sunDir);
        float tw = smoothstep(-14.0, -4.0, sunEl) * (1.0 - smoothstep(0.0, 8.0, sunEl));
        float side = pow(0.5 + 0.5 * cs, 5.0);
        float low = exp(-h * 7.0);
        vec3 glowCol = mix(vec3(0.95, 0.32, 0.1), vec3(1.0, 0.72, 0.38), smoothstep(-8.0, 1.0, sunEl) * (1.0 - h));
        col += glowCol * tw * side * low * 0.85;
        // 反方向天空低處淡淡的粉紫（地影上方的維納斯帶）
        col += vec3(0.32, 0.17, 0.3) * tw * pow(max(-cs, 0.0), 3.0) * exp(-h * 10.0) * 0.4;
        // 白天太陽周圍的亮暈
        col += vec3(1.0, 0.95, 0.85) * smoothstep(-2.0, 10.0, sunEl) * pow(max(cs, 0.0), 24.0) * 0.35;
        gl_FragColor = vec4(col, 1.0);
      }`,
  }),
);
skyDome.renderOrder = -1000;
skyDome.frustumCulled = false;
skyDome.visible = false;
scene.add(skyDome);
const SPACE_BG = new THREE.Color(0x03050b);

let observer = { name: '台灣', lat: 23.6978, lng: 120.9605 };
let observerGd = null; // satellite.js form of observer (radians, km)
const up = new THREE.Vector3(), east = new THREE.Vector3(), north = new THREE.Vector3();
const taiwanGroup = new THREE.Group();
const skyGrid = new THREE.Group();
skyGrid.visible = false;
// 仰望的地平座標格線：仰角 30°、60° 的圓和每 45° 的方位線（黃色地平線不算，一直顯示）。「地平格線」開關，預設開
const ALTAZ_KEY = 'altaz-enabled';
let altAzOn = true;
const altAzLines = [];
// 黃色地平線：「地平線」開關（預設開，網址 ?horizon=0 關），月球、行星的仰望也一起
const HORIZON_KEY = 'horizon-enabled';
let horizonOn = true, horizonLine = null;
scene.add(taiwanGroup, skyGrid);

function skyDirection(az, el, out = new THREE.Vector3()) {
  const a = az * DEG, e = el * DEG;
  return out.copy(east).multiplyScalar(Math.sin(a) * Math.cos(e))
    .addScaledVector(north, Math.cos(a) * Math.cos(e))
    .addScaledVector(up, Math.sin(e));
}

// 台灣海岸線（本島、澎湖、金門、綠島、蘭嶼…）：Natural Earth 1:10m（公有領域），tools/make-coastline.py 產生。
// 一般的 THREE.Line 在 WebGL 只能畫 1 像素，所以用 Line2（寬度單位是像素，視窗大小改變時要更新 resolution）。
const COAST_COLOR = 0x00ffff, COAST_WIDTH_PX = 2, COAST_ALT_KM = 1;
const coastMaterial = new LineMaterial({ color: COAST_COLOR, linewidth: COAST_WIDTH_PX, transparent: true, depthWrite: false });
async function loadCoastline() {
  try {
    const res = await fetch('taiwan-coast.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const v = new THREE.Vector3();
    for (const ring of await res.json()) {
      const pos = [];
      for (const [la, ln] of ring) {
        geoToVec(la, ln, COAST_ALT_KM, v);
        pos.push(v.x, v.y, v.z);
      }
      const geo = new LineGeometry();
      geo.setPositions(pos);
      const l = new Line2(geo, coastMaterial);
      l.computeLineDistances();
      taiwanGroup.add(l);
    }
  } catch (err) {
    console.warn('台灣海岸線載入失敗', err);
  }
}

function line(points, color, opacity = 1) {
  return new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
  );
}

function buildObserver() {
  geoToVec(observer.lat, observer.lng, 0, up).normalize();
  const lam = observer.lng * DEG;
  east.set(-Math.sin(lam), 0, -Math.cos(lam));
  north.crossVectors(up, east);

  const R = 30;
  const P = up.clone().multiplyScalar(1.0015);
  const at = (az, el) => P.clone().addScaledVector(skyDirection(az, el), R);
  for (const el of [0, 30, 60]) {
    const ring = [];
    for (let az = 0; az <= 360; az += 3) ring.push(at(az, el));
    const l = line(ring, el === 0 ? 0xffd166 : 0x8fa6c4, el === 0 ? 0.9 : 0.3);
    if (el) { l.visible = altAzOn; altAzLines.push(l); } // 仰角圈跟著「地平格線」開關
    else { l.visible = horizonOn; horizonLine = l; } // 黃色地平線跟著「地平線」開關
    skyGrid.add(l);
  }
  for (let az = 0; az < 360; az += 45) {
    const arc = [];
    for (let el = 0; el <= 90; el += 3) arc.push(at(az, el));
    const l = line(arc, 0x8fa6c4, 0.22);
    l.visible = altAzOn;
    altAzLines.push(l);
    skyGrid.add(l);
  }
}

// Lights for the satellite models only; the Earth uses its own shader.
const sunLight = new THREE.DirectionalLight(0xffffff, 2.6);
scene.add(sunLight, new THREE.AmbientLight(0xffffff, 0.55));
// 金屬外皮要有東西可以反射，不然只剩太陽的亮點、其他地方全黑。只影響衛星模型（地球、圖塊用自己的 shader）。
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.8;

const MODEL_PX = 40, MODEL_PX_SELECTED = 60; // on-screen size of a model (longest side)

const sats = new Map();
let selectedId = null;
let view = 'space';
let spin = false; // 地球自轉模式（見 setSpin）
// 工具列的「軌道」「邊框」「地標」開關（見 setOrbits、setBorders、setLandmarks），預設都開
let orbitsOn = true, bordersOn = true, landmarksOn = true, placeNamesOn = true, satsOn = true;
let solar = null;  // 太陽系示意模式（SolarSystem，見 setSolar）
const solarOn = () => Boolean(solar?.on);
let panX = 0, panY = 0, panDrag = null; // 太空俯瞰按住滾輪拖曳的畫面平移（像素，見 applyPan）
let lunar = null;  // 月球視角（LunarView，見 setLunar）
const lunarOn = () => Boolean(lunar?.on);
const otherView = () => solarOn() || lunarOn(); // 地球畫面整個被換掉（太陽系或月球視角）
let skyView = null; // 從月球、行星表面仰望（SkyView，見 syncSky）；地球的仰望是 view === 'sky'
const skyOn = () => Boolean(skyView?.on);
let polling = false;

function makeLabel(className, text) {
  const el = document.createElement('div');
  el.className = `label ${className}`;
  el.textContent = text;
  el.style.display = 'none';
  labelsEl.append(el);
  return el;
}

function createSat(id) {
  const used = new Set([...sats.values()].map((s) => s.colorIndex));
  let colorIndex = 0;
  while (used.has(colorIndex) && colorIndex < COLORS.length - 1) colorIndex++;
  const color = new THREE.Color(COLORS[colorIndex]);

  const model = makeSatModel(modelKind(id, null));
  model.visible = false;

  const pathGeo = new THREE.BufferGeometry();
  pathGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PATH_POINTS * 3), 3));
  pathGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(PATH_POINTS * 3), 3));
  pathGeo.setDrawRange(0, 0);
  const path = new THREE.Line(pathGeo, new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  path.frustumCulled = false;
  path.visible = orbitsOn;

  const link = line([new THREE.Vector3(), new THREE.Vector3()], color, 0.65);
  link.frustumCulled = false;
  link.visible = false;

  const tail = makeTail(color);

  scene.add(model, path, link, tail);

  const label = makeLabel('', initialName(id));
  label.addEventListener('click', () => select(id));

  const s = {
    id, colorIndex, color, model, path, link, tail, label,
    lastPos: new THREE.Vector3(), forward: new THREE.Vector3(),
    name: initialName(id), samples: [], satrec: null, state: null, error: null,
    busy: false, nextFetch: 0, nextTle: 0, pathAt: -Infinity, row: null,
    pos: new THREE.Vector3(),
  };
  s.row = makeRow(s);
  sats.set(id, s);
  markPassesDirty();
  return s;
}

function removeSat(s) {
  scene.remove(s.model, s.path, s.link, s.tail);
  disposeTail(s.tail);
  disposeModel(s.model);
  s.path.geometry.dispose(); s.path.material.dispose();
  s.link.geometry.dispose(); s.link.material.dispose();
  s.label.remove();
  s.row.el.remove();
  hideSatTip(); // 按 × 移除時游標還在列上，mouseleave 不會觸發
  sats.delete(s.id);
  markPassesDirty();
  if (selectedId === s.id) select(null);
  saveIds();
  renderCount();
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
async function api(path) {
  const res = await fetch(path);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error || `HTTP ${res.status}`);
  return body;
}

async function loadPositions(s, now) {
  s.busy = true;
  try {
    const data = await api(`/api/positions/${s.id}`);
    if (!sats.has(s.id)) return;
    s.samples = data.positions;
    s.error = null;
    s.nextFetch = Math.max(now + 15, data.positions[data.positions.length - 1].t - 90);
    if (s.name !== data.satname) {
      s.name = data.satname;
      s.label.textContent = s.name;
      s.row.name.textContent = s.name;
      s.row.name.title = `${s.name}（NORAD ${s.id}）`;
    }
    if (data.transactions != null) {
      $('quota').textContent = L(`N2YO 位置查詢：最近 60 分鐘 ${data.transactions} / 1000 次`, `N2YO position queries: ${data.transactions} / 1000 in the last 60 min`);
    }
  } catch (err) {
    s.error = err.message;
    s.nextFetch = now + (err.status === 404 ? 600 : 60);
    if (err.status === 401) { polling = false; showKeyNotice(err.message); }
  } finally {
    s.busy = false;
  }
}

async function loadTle(s, now) {
  s.nextTle = now + 600; // retry interval; replaced on success
  try {
    const { line1, line2 } = await api(`/api/tle/${s.id}`);
    if (!sats.has(s.id)) return;
    s.satrec = sgp4.twoline2satrec(line1, line2);
    s.tle = { line1, line2 };
    const kind = modelKind(s.id, s.satrec);
    if (kind !== s.model.userData.kind) { // e.g. an added satellite turns out to be geostationary
      scene.remove(s.model);
      disposeModel(s.model);
      s.model = makeSatModel(kind);
      s.model.visible = false;
      scene.add(s.model);
    }
    s.nextTle = now + 6 * 3600;
    s.pathAt = -Infinity;
    markPassesDirty();
  } catch { /* the orbit line is optional; the live position still works */ }
}

function poll() {
  if (!polling) return;
  const now = Date.now() / 1000;
  for (const s of sats.values()) {
    if (!sim && !s.busy && now >= s.nextFetch) loadPositions(s, now);
    if (now >= s.nextTle) loadTle(s, now);
  }
}

function sampleAt(samples, now) {
  if (!samples.length) return null;
  const first = samples[0], last = samples[samples.length - 1];
  if (now < first.t) return now > first.t - 10 ? first : null;
  if (now > last.t) return null;
  let lo = 0, hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= now) lo = mid; else hi = mid;
  }
  return [samples[lo], samples[hi]];
}

const va = new THREE.Vector3(), vb = new THREE.Vector3();
function stateFromSamples(s, now) {
  const found = sampleAt(s.samples, now);
  if (!found) return null;
  const [a, b] = Array.isArray(found) ? found : [found, found];
  const f = b.t > a.t ? (now - a.t) / (b.t - a.t) : 0;
  // Interpolate in 3D so the ±180° longitude seam needs no special case.
  geoToVec(a.lat, a.lng, a.alt, va);
  geoToVec(b.lat, b.lng, b.alt, vb);
  s.pos.copy(va).lerp(vb, f);
  const dAz = ((b.az - a.az + 540) % 360) - 180;
  return {
    alt: a.alt + (b.alt - a.alt) * f, lat: a.lat, lng: a.lng,
    az: (a.az + dAz * f + 360) % 360,
    el: a.el + (b.el - a.el) * f,
  };
}

function stateFromTle(s, ms) {
  if (!s.satrec || !observerGd) return null;
  const date = new Date(ms);
  const pv = sgp4.propagate(s.satrec, date);
  if (!pv || !pv.position) return null;
  const gmst = sgp4.gstime(date);
  const g = sgp4.eciToGeodetic(pv.position, gmst);
  const look = sgp4.ecfToLookAngles(observerGd, sgp4.eciToEcf(pv.position, gmst));
  const lat = g.latitude / DEG, lng = g.longitude / DEG;
  geoToVec(lat, lng, g.height, s.pos);
  return { alt: g.height, lat, lng, az: ((look.azimuth / DEG) + 360) % 360, el: look.elevation / DEG };
}

function updateSat(s, ms) {
  s.state = sim ? stateFromTle(s, ms) : stateFromSamples(s, ms / 1000);
  s.path.visible = orbitsOn && satsOn;
  if (!s.state || !satsOn) { // 「人造衛星」關掉時照樣算位置（清單、過境要用），只是不畫
    s.model.visible = s.link.visible = s.tail.visible = false;
    return;
  }

  const selected = s.id === selectedId;
  updateTail(s, ms, selected);
  placeModel(s, selected);

  // 同步衛星（向日葵 9 號等）一直在地平線上，連線一直都在，所以跟著「軌道」開關
  const geo = s.satrec && (2 * Math.PI) / s.satrec.no > 1300;
  const showLink = view === 'space' && s.state.el > 0 && (orbitsOn || !geo);
  s.link.visible = showLink;
  if (showLink) {
    const p = s.link.geometry.attributes.position;
    p.setXYZ(0, up.x, up.y, up.z);
    p.setXYZ(1, s.pos.x, s.pos.y, s.pos.z);
    p.needsUpdate = true;
  }
}

// 彗星尾巴（tail.js）：剛飛過的那段軌跡，長度 = 軌道週期的 TAIL_FRACTION。
// 點用 SGP4 算，整條平移到衛星目前顯示的位置（即時模式的位置來自 N2YO，和 SGP4 差幾公里），頭才接得上。
// 同步衛星在地球固定座標裡幾乎不動，尾巴只會是一團光，不畫。
const TAIL_FRACTION = 0.1;
const tailPts = Array.from({ length: TAIL_POINTS }, () => new THREE.Vector3());
const tailShift = new THREE.Vector3();
function sgp4Point(s, ms, out, gmst) {
  const date = new Date(ms);
  const pv = sgp4.propagate(s.satrec, date);
  if (!pv || !pv.position) return false;
  const g = sgp4.eciToGeodetic(pv.position, gmst ?? sgp4.gstime(date));
  geoToVec(g.latitude / DEG, g.longitude / DEG, g.height, out);
  return true;
}
function updateTail(s, ms, selected) {
  const periodMin = s.satrec ? (2 * Math.PI) / s.satrec.no : Infinity;
  s.tail.visible = false;
  if (!orbitsOn || periodMin > 1300 || !sgp4Point(s, ms, tailShift)) return;
  tailShift.subVectors(s.pos, tailShift);
  const span = periodMin * 60000 * TAIL_FRACTION;
  const gmst = spin ? sgp4.gstime(new Date(ms)) : undefined; // 地球自轉模式：尾巴也畫在太空座標
  for (let i = 0; i < TAIL_POINTS; i++) {
    if (!sgp4Point(s, ms - (span * i) / (TAIL_POINTS - 1), tailPts[i], gmst)) return;
    tailPts[i].add(tailShift);
  }
  setTailPoints(s.tail, tailPts);
  const u = s.tail.material.uniforms;
  u.opacity.value = selected ? 1 : 0.8;
  u.widthPx.value = (selected ? 20 : 15) * renderer.getPixelRatio(); // shader 用畫布實際像素
  s.tail.visible = true;
}

// Orient the model like a real satellite (bottom toward Earth, nose along its
// motion) and size it to a fixed number of pixels, since at true scale even
// the ISS would be far smaller than a pixel.
const mUp = new THREE.Vector3(), mRight = new THREE.Vector3(), mFwd = new THREE.Vector3(), mBasis = new THREE.Matrix4();
function placeModel(s, selected) {
  const m = s.model;
  m.position.copy(s.pos);
  mUp.copy(s.pos).normalize();
  mFwd.copy(s.pos).sub(s.lastPos);
  if (mFwd.lengthSq() > 1e-11 && mFwd.lengthSq() < 0.01) s.forward.copy(mFwd); // ignore jumps (sim seek)
  s.lastPos.copy(s.pos);
  mFwd.copy(s.forward).addScaledVector(mUp, -s.forward.dot(mUp));
  if (mFwd.lengthSq() < 1e-14) {
    // Not moving relative to the ground (geostationary) or no history yet: face east.
    const lam = Math.atan2(-s.pos.z, s.pos.x);
    mFwd.set(-Math.sin(lam), 0, -Math.cos(lam));
  }
  mFwd.normalize();
  mRight.crossVectors(mUp, mFwd);
  m.quaternion.setFromRotationMatrix(mBasis.makeBasis(mRight, mUp, mFwd));

  const worldPerPx = (2 * camera.position.distanceTo(s.pos) * Math.tan((camera.fov * DEG) / 2)) / canvas.clientHeight;
  // Cap at the orbit height so low-orbit models never sink into the Earth when zoomed out.
  const altUnits = s.pos.length() - 1;
  const scale = Math.min(worldPerPx * (selected ? MODEL_PX_SELECTED : MODEL_PX), Math.max(altUnits * 1.6, 0.004));
  m.scale.setScalar(scale);

  // Earth's shadow (cylinder model): dark when behind the Earth relative to the Sun.
  const sun = earthUniforms.sunDir.value;
  const d = s.pos.dot(sun);
  setModelLit(m, d > 0 || mFwd.copy(s.pos).addScaledVector(sun, -d).lengthSq() > 1);
  m.visible = true;
  return scale / worldPerPx; // size on screen in pixels
}

const pathPoint = new THREE.Vector3();
function updatePath(s, nowMs) {
  if (!s.satrec) return;
  const period = (2 * Math.PI) / s.satrec.no; // minutes
  const start = -0.15 * period, span = 1.15 * period;
  const pos = s.path.geometry.attributes.position;
  const col = s.path.geometry.attributes.color;
  // 地球自轉模式：全部的點都用「現在」的地球角度換算，畫出來是太空中閉合的軌道橢圓；
  // 之後每幀由 applySpin() 依地球多轉的角度旋轉整條線
  const gmstNow = spin ? sgp4.gstime(new Date(nowMs)) : null;
  s.pathGmst = gmstNow;
  s.path.rotation.y = 0;
  let n = 0;
  for (let i = 0; i < PATH_POINTS; i++) {
    const offset = start + (span * i) / (PATH_POINTS - 1);
    const date = new Date(nowMs + offset * 60000);
    const pv = sgp4.propagate(s.satrec, date);
    if (!pv || !pv.position) continue;
    const g = sgp4.eciToGeodetic(pv.position, gmstNow ?? sgp4.gstime(date));
    geoToVec(g.latitude / DEG, g.longitude / DEG, g.height, pathPoint);
    pos.setXYZ(n, pathPoint.x, pathPoint.y, pathPoint.z);
    const fade = offset < 0 ? 0.55 * (1 + offset / (0.15 * period)) + 0.1 : 0.75 - 0.55 * (offset / period);
    col.setXYZ(n, s.color.r * fade, s.color.g * fade, s.color.b * fade);
    n++;
  }
  s.path.geometry.setDrawRange(0, n);
  pos.needsUpdate = col.needsUpdate = true;
}

const COMPASS = isEn ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] : ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
const compassName = (az) => COMPASS[Math.round(az / 45) % 8];

function makeRow(s) {
  const el = document.createElement('li');
  el.className = 'row';
  el.tabIndex = 0;
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = COLORS[s.colorIndex];
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = s.name;
  const elev = document.createElement('span');
  elev.className = 'elev';
  const remove = document.createElement('button');
  remove.className = 'remove';
  remove.type = 'button';
  remove.textContent = '×';
  remove.setAttribute('aria-label', L('移除', 'Remove'));
  remove.addEventListener('click', (e) => { e.stopPropagation(); removeSat(s); });
  const sub = document.createElement('span');
  sub.className = 'sub';
  el.append(dot, name, elev, remove, sub);
  el.addEventListener('click', () => select(s.id));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') select(s.id); });
  el.addEventListener('mouseenter', () => showSatTip(s, el));
  el.addEventListener('focus', () => showSatTip(s, el));
  el.addEventListener('mouseleave', hideSatTip);
  el.addEventListener('blur', hideSatTip);
  $('list').append(el);
  return { el, name, elev, sub };
}

// 滑鼠移到清單上的衛星時，在清單左邊顯示簡介（sat-info.js）
const satTip = document.createElement('div');
satTip.id = 'sat-tip';
satTip.setAttribute('role', 'tooltip');
satTip.hidden = true;
document.body.append(satTip);
function showSatTip(s, rowEl) {
  const info = satInfo(s);
  showInfoTip({ ...info, title: info.title || `NORAD ${s.id}`, facts: [`NORAD ${s.id}`, ...info.facts] }, rowEl);
}
// info：{ title, zh?, kind, text, facts }（facts 是字串陣列；zh = 中文名稱，有的話在標題下註明）
function showInfoTip(info, rowEl) {
  const head = document.createElement('div');
  head.className = 'tip-head';
  const title = document.createElement('strong');
  title.textContent = info.title;
  head.append(title);
  if (info.kind) {
    const kind = document.createElement('span');
    kind.className = 'tip-kind';
    kind.textContent = info.kind;
    head.append(kind);
  }
  const zh = document.createElement('div');
  zh.className = 'tip-zh';
  zh.textContent = info.zh ? L(`中文名稱：${info.zh}`, `Chinese name: ${info.zh}`) : '';
  zh.hidden = !info.zh;
  const text = document.createElement('p');
  text.textContent = info.text;
  const facts = document.createElement('div');
  facts.className = 'tip-facts';
  facts.textContent = info.facts.join(' · ');
  satTip.replaceChildren(head, zh, text, facts);
  satTip.hidden = false;
  const row = rowEl.getBoundingClientRect();
  const panel = $('panel').getBoundingClientRect();
  const h = satTip.offsetHeight;
  satTip.style.left = `${Math.max(8, panel.left - satTip.offsetWidth - 10)}px`;
  satTip.style.top = `${Math.min(Math.max(8, row.top), innerHeight - h - 8)}px`;
}
function hideSatTip() { satTip.hidden = true; }

function refreshList() {
  const elOf = (s) => (s.state ? s.state.el : -999);
  const ordered = [...sats.values()].sort((a, b) => elOf(b) - elOf(a));
  ordered.forEach((s, i) => {
    const { el, elev, sub } = s.row;
    if ($('list').children[i] !== el) $('list').insertBefore(el, $('list').children[i]);
    if (s.state) {
      const { el: e, az, alt, lat, lng } = s.state;
      elev.textContent = `${e >= 0 ? '+' : '−'}${Math.abs(e).toFixed(1)}°`;
      elev.classList.toggle('up', e > 0);
      const detail = s.id === selectedId ? ` · ${lat.toFixed(2)}°, ${lng.toFixed(2)}°` : '';
      sub.textContent = `${L('高度', 'Alt')} ${Math.round(alt).toLocaleString()} km · ${L('方位', 'Az')} ${az.toFixed(0)}° ${compassName(az)}${detail}`;
    } else {
      elev.textContent = '';
      elev.classList.remove('up');
      sub.textContent = sim ? L('沒有軌道資料（TLE），無法模擬', 'No orbit data (TLE), cannot simulate')
        : s.error ? s.error : s.samples.length ? L('資料已過期，等待更新', 'Data expired, waiting for update') : L('載入中…', 'Loading…');
    }
    sub.classList.toggle('err', !s.state && Boolean(s.error));
  });
}

function renderCount() {
  $('count').textContent = `${sats.size} / ${MAX_SATS}${L('，依仰角排序', ', sorted by elevation')}`;
}

function select(id) {
  selectedId = selectedId === id ? null : id;
  for (const s of sats.values()) {
    const on = s.id === selectedId;
    s.label.classList.toggle('selected', on);
    s.row.el.classList.toggle('selected', on);
    s.path.material.opacity = selectedId === null || on ? 1 : 0.3;
  }
  const s = sats.get(selectedId);
  if (s?.state) {
    if (view === 'sky') {
      lookAz = s.state.az;
      lookEl = THREE.MathUtils.clamp(s.state.el, -5, 85);
    } else {
      // High orbits can sit behind or beside the home camera; frame Taiwan and the satellite together.
      ndc.copy(s.pos).project(camera);
      if (ndc.z >= 1 || Math.abs(ndc.x) > 0.9 || Math.abs(ndc.y) > 0.9) {
        const r = s.pos.length();
        camera.position.copy(up).add(va.copy(s.pos).normalize()).setLength(Math.min(r * 2.6, controls.maxDistance));
      }
    }
  }
  refreshList();
}

function saveIds() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify([...sats.keys()])); } catch { /* optional */ }
}
function loadIds() {
  try {
    const ids = JSON.parse(localStorage.getItem(STORE_KEY));
    if (Array.isArray(ids) && ids.every(Number.isInteger)) return ids.slice(0, MAX_SATS);
  } catch { /* use defaults */ }
  return DEFAULT_IDS;
}

// 加入衛星：輸入 NORAD 編號，或從下拉選單選（sat-info.js 的 CATALOG 裡還沒追蹤的）
const addInput = $('add-id');
const addMenu = $('add-menu');
let menuItems = [], menuIndex = -1;

function addSat(id) {
  if (lunarOn()) {
    if (typeof id !== 'string' || !lunar.hidden.has(id)) {
      addInput.setCustomValidity(lunar.hidden.size ? L('請從清單選一顆繞月衛星', 'Pick a lunar orbiter from the list') : L('五顆繞月衛星都已在清單上', 'All five lunar orbiters are already listed'));
      addInput.reportValidity();
      return false;
    }
    addInput.value = '';
    setLunarHidden(id, false);
    return true;
  }
  if (!Number.isInteger(id) || id <= 0 || sats.has(id) || sats.size >= MAX_SATS) {
    addInput.setCustomValidity(sats.has(id) ? L('已在清單中', 'Already in the list') : sats.size >= MAX_SATS ? L(`最多 ${MAX_SATS} 顆`, `At most ${MAX_SATS}`) : L('請輸入 NORAD 編號，或從清單選一顆', 'Enter a NORAD number or pick one from the list'));
    addInput.reportValidity();
    return false;
  }
  createSat(id);
  addInput.value = '';
  saveIds();
  renderCount();
  poll();
  return true;
}

function renderAddMenu() {
  const q = addInput.value.trim().toLowerCase();
  menuItems = lunarOn() ? lunarMenuItems(q) : CATALOG.filter((c) => !sats.has(c.id)
    && (!q || String(c.id).startsWith(q) || c.en.toLowerCase().includes(q)
      || c.name.toLowerCase().includes(q) || c.kind.includes(q)));
  menuIndex = -1;
  hideSatTip();
  const rows = menuItems.map((c, i) => {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.id = `add-opt-${c.id}`;
    const name = document.createElement('span');
    name.className = 'menu-name';
    name.textContent = c.en;
    const meta = document.createElement('span');
    meta.className = 'menu-meta';
    meta.textContent = c.kind;
    li.append(name, meta);
    li.addEventListener('mousedown', (e) => e.preventDefault()); // 不要讓輸入框失去焦點
    li.addEventListener('mouseenter', () => setMenuIndex(i, false));
    li.addEventListener('click', () => { if (addSat(c.id)) renderAddMenu(); });
    return li;
  });
  if (!rows.length) {
    const li = document.createElement('li');
    li.className = 'menu-empty';
    li.textContent = lunarOn() ? (lunar.hidden.size ? L('沒有符合的繞月衛星', 'No matching lunar orbiter') : L('五顆繞月衛星都已在清單上', 'All five lunar orbiters are already listed'))
      : /^\d+$/.test(q) ? L(`清單裡沒有，按「加入」直接追蹤 ${q}`, `Not in the list; press "Add" to track ${q}`) : L('沒有符合的衛星', 'No matching satellite');
    rows.push(li);
  }
  addMenu.replaceChildren(...rows);
  addMenu.hidden = false;
  addInput.setAttribute('aria-expanded', 'true');
}

function setMenuIndex(i, scroll = true) {
  const lis = addMenu.querySelectorAll('[role=option]');
  lis[menuIndex]?.classList.remove('active');
  menuIndex = i;
  const li = lis[i];
  if (!li) { addInput.removeAttribute('aria-activedescendant'); hideSatTip(); return; }
  li.classList.add('active');
  addInput.setAttribute('aria-activedescendant', li.id);
  if (scroll) li.scrollIntoView({ block: 'nearest' });
  if (lunarOn()) lunarTip(menuItems[i].id, li); else showSatTip({ id: menuItems[i].id }, li);
}

function closeAddMenu() {
  addMenu.hidden = true;
  addInput.setAttribute('aria-expanded', 'false');
  addInput.removeAttribute('aria-activedescendant');
  hideSatTip();
}

addInput.addEventListener('focus', renderAddMenu);
addInput.addEventListener('click', () => { if (addMenu.hidden) renderAddMenu(); });
addInput.addEventListener('blur', closeAddMenu);
addInput.addEventListener('input', () => { addInput.setCustomValidity(''); renderAddMenu(); });
addInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (addMenu.hidden) renderAddMenu();
    if (!menuItems.length) return;
    const step = e.key === 'ArrowDown' ? 1 : -1;
    setMenuIndex((menuIndex + step + menuItems.length) % menuItems.length);
  } else if (e.key === 'Escape') {
    closeAddMenu();
  } else if (e.key === 'Enter' && !addMenu.hidden && menuIndex >= 0) {
    e.preventDefault();
    if (addSat(menuItems[menuIndex].id)) renderAddMenu();
  }
});
$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = addInput.value.trim();
  // 打的是名稱：用選單裡第一個符合的
  const id = /^\d+$/.test(text) && !lunarOn() ? Number(text) : menuItems[0]?.id;
  if (addSat(id)) renderAddMenu();
});

// Views
const HOME_LOOK_EL = 28;
let lookAz = 180, lookEl = HOME_LOOK_EL;
let savedSpacePos = null;
const compassLabels = [];
let taiwanLabel;
let homeLabel, homePos; // 使用者的家（/api/config 的 home）

// 鏡頭飛到 dir 方向（地心往外）正上方 altKm，朝正下方看；約 1.2 秒。拖曳或滾輪會中斷。
let camFly = null;
function flyTo(dir, altKm, dur = 1200, onArrive = null) {
  if (solarOn()) setSolar(false);
  if (lunarOn()) setLunar(false);
  if (view !== 'space') setView('space');
  const from = camera.position.clone();
  camFly = {
    from: from.clone().normalize(), to: dir.clone().normalize(),
    fromAlt: Math.max(from.length() - 1, 1e-6), toAlt: altKm / EARTH_KM,
    t0: performance.now(), dur, onArrive,
  };
  tilt = heading = 0;
  controls.enableDamping = false; // 清掉拖曳的慣性，不然到了之後還會滑一下
}
const flyQ = new THREE.Quaternion(), flyQk = new THREE.Quaternion();
function applyFly() {
  if (!camFly) return;
  const k = Math.min(1, (performance.now() - camFly.t0) / camFly.dur);
  // 回家的飛行用比較平均的速度，穿過雲層那段才不會一閃而過
  const e = camFly.dur === GO_HOME_FLY_MS ? k * k * (3 - 2 * k) : k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
  flyQ.setFromUnitVectors(camFly.from, camFly.to);
  flyQk.identity().slerp(flyQ, e);
  const la = Math.log(camFly.fromAlt), lb = Math.log(camFly.toAlt);
  camera.position.copy(camFly.from).applyQuaternion(flyQk).setLength(1 + Math.exp(la + (lb - la) * e));
  if (k >= 1) {
    const { onArrive } = camFly;
    endFly();
    onArrive?.();
  }
}
function endFly() {
  if (!camFly) return;
  camFly = null;
  controls.enableDamping = true;
}
canvas.addEventListener('pointerdown', endFly);
canvas.addEventListener('wheel', endFly, { passive: true });

// 側欄「地標」和音控「My Home／Go home／回家／home」：從任何畫面回到地球、停止自轉、打開地標和邊框，
// 慢慢（GO_HOME_FLY_MS）飛到家上空最低高度（看得到房子的航照）
const GO_HOME_FLY_MS = 10000;
function goHome() {
  if (!homePos) return false;
  if (otherView()) $('earth-view').click(); // 和按「地球」一樣（含換地球的音樂）
  if (spin) setSpin(false); // 自轉時鏡頭會一直繞著轉，飛不到家
  if (!landmarksOn) setLandmarks(true);
  if (!bordersOn) setBorders(true);
  flyTo(homePos, CLOSE_MIN_KM, GO_HOME_FLY_MS, () => { if (spin) setSpin(false); }); // 飛的途中又開了自轉，到了也關掉
  return true;
}
// 已經在家上空（或正在飛過去）
const atHome = () => !otherView() && view === 'space' && homePos != null
  && (camFly ? camFly.dur === GO_HOME_FLY_MS : camera.position.distanceTo(homePos) * EARTH_KM < 1);

function homeSpace() {
  endFly();
  tilt = heading = 0;
  panX = panY = 0;
  applyPan();
  camera.position.copy(up).multiplyScalar(3.4);
  controls.target.set(0, 0, 0);
  controls.update();
}

function setView(next) {
  if (view === 'space' && next === 'sky') savedSpacePos = camera.position.clone();
  view = next;
  if (view === 'sky') { panX = panY = 0; applyPan(); }
  const space = view === 'space';
  controls.enabled = space && !otherView();
  atmosphere.visible = space;
  ground.visible = !space;
  if (space) scene.background = SPACE_BG;
  taiwanGroup.visible = space && bordersOn;
  if (!space) { taiwanTiles?.hideAll(); photoTiles?.hideAll(); }
  skyGrid.visible = !space;
  camera.near = space ? 0.05 : 0.0005;
  camera.fov = space ? 45 : 70;
  camera.updateProjectionMatrix();
  if (space) {
    camera.up.set(0, 1, 0);
    camera.position.copy(savedSpacePos ?? up.clone().multiplyScalar(3.4));
    controls.update();
  } else {
    camera.up.copy(up);
    camera.position.copy(up).multiplyScalar(1.0015);
  }
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  updateHint();
}

// 太陽系、仰望畫面的貼圖和星表出處（CC BY 4.0 要標示）
const TEX_CREDIT = L('貼圖：Solar System Scope（CC BY 4.0）、冥王星 NASA／New Horizons；星空：耶魯亮星星表、銀河 ESO/S. Brunier（CC BY 4.0）', 'Textures: Solar System Scope (CC BY 4.0), Pluto NASA/New Horizons; stars: Yale Bright Star Catalogue, Milky Way ESO/S. Brunier (CC BY 4.0)');
function updateHint() {
  let text = L('拖曳移動・右鍵（或 Shift＋左鍵）拖曳斜看・按住滾輪拖曳平移畫面・滾輪縮放・彩色直線連接台灣與地平線上的衛星・點選清單可標示軌道・銀河：ESO/S. Brunier（CC BY 4.0）',
    'Drag to rotate · right-drag (or Shift+drag) to tilt · middle-drag to pan · wheel to zoom · colored lines link Taiwan to satellites above the horizon · click the list to highlight an orbit · Milky Way: ESO/S. Brunier (CC BY 4.0)');
  if (skyOn()) {
    const b = BODIES[skyView.body], i = skyView.info;
    const ns = isEn ? (v, p, n) => `${Math.abs(v).toFixed(1)}°${v >= 0 ? p : n}` : (v, p, n) => `${v >= 0 ? p : n} ${Math.abs(v).toFixed(1)}°`;
    const sunTxt = i.sun ? `${L('太陽仰角', 'Sun elevation')} ${i.sun.el >= 0 ? '+' : '−'}${Math.abs(i.sun.el).toFixed(1)}°（${i.sun.el > 0 ? L('白天', 'day') : L('夜晚', 'night')}）` : '';
    const where = `${ns(i.lat ?? 0, L('北緯', 'N'), L('南緯', 'S'))}${L('、', ', ')}${ns((((i.lon ?? 0) + 180) % 360) - 180, L('東經', 'E'), L('西經', 'W'))}`;
    text = [isEn ? `Looking up from ${b.en} (${where})` : `從${b.name}的${i.place ?? ''}（${where}）仰望`, sunTxt,
      SITES[skyView.body].cloudy ? L('金星被厚厚的硫酸雲包住，地面看不到太陽和星空', 'Venus is wrapped in thick sulfuric-acid clouds: no Sun or stars from the ground') : '',
      SITES[skyView.body].gas ? L('氣體行星沒有地面，這是站在雲頂', 'Gas giants have no ground: this is the cloud top') : '',
      L('拖曳轉動視線・滾輪縮放・點天體名稱對準放大（看得到相位、土星環）・天體在真實方向和真實視大小（太小時放大到幾像素）', 'Drag to look around · wheel to zoom · click a name to zoom in on it (phases, Saturn\'s rings) · bodies at true direction and apparent size (enlarged to a few pixels when tiny)'), TEX_CREDIT].filter(Boolean).join('・');
  } else if (lunarOn()) {
    text = isEn
      ? `Moon view: drag to rotate · right- or middle-drag to pan · wheel zooms toward the cursor (double-click to re-center) · Moon, orbiters and Earth at true positions and sizes (NASA JPL Horizons; Moon texture Solar System Scope / NASA LRO, CC BY 4.0) · ${spin ? 'Rotation: stars fixed, Moon and Earth rotate' : 'Camera follows the Moon (press "Rotation" to see the Moon and Earth spin)'}`
      : `月球視角：拖曳旋轉・右鍵或按住滾輪拖曳平移・滾輪往游標處縮放（旋轉中心跟著移過去，雙擊回到月球中心）・月球、衛星、地球都是真實位置和大小（NASA JPL Horizons 星曆；月球貼圖 Solar System Scope／NASA LRO，CC BY 4.0）・${spin ? '自轉：星空固定，看得到月球和地球自轉' : '鏡頭跟著月球轉（按「自轉」看月球和地球自轉）'}`;
    const ms = clockMs();
    const extra = lunar.allPast(ms)
      ? [lunar.status, L('模擬時間已超過所有繞月衛星的 JPL 星曆預報，按「回到即時」回到現在', 'Simulated time is past all JPL ephemerides of the lunar orbiters; press "Back to live"')].filter(Boolean)
      : [lunar.status, ...lunar.missing(ms)].filter(Boolean);
    if (extra.length) text += `・${extra.join('・')}`;
  } else if (solarOn()) {
    text = L('太陽系示意：拖曳旋轉・右鍵或按住滾輪拖曳平移・滾輪縮放・方向是真的；距離開根號縮放、大小放大（不是真實比例）・', 'Solar system sketch: drag to rotate · right- or middle-drag to pan · wheel to zoom · directions are real; distances square-rooted, sizes enlarged (not to scale) · ') + TEX_CREDIT;
  } else if (view === 'sky') {
    const known = [...sats.values()].filter((s) => s.state);
    text = known.length && !known.some((s) => s.state.el > 0)
      ? L(`目前清單中沒有衛星在${observer.name}的地平線上`, `No tracked satellite is above the horizon of ${observer.name}`)
      : isEn
        ? `Drag to look around · wheel to zoom · ${horizonOn ? 'yellow circle = horizon' : 'horizon off'}${altAzOn ? '; faint circles = 30°, 60° elevation, lines every 45° azimuth' : ''} · click the list to aim at a satellite`
        : `拖曳轉動視線・滾輪縮放・${horizonOn ? '黃色圓為地平線' : '地平線已關'}${altAzOn ? '，淺色圓為仰角 30°、60°，斜線是每 45° 的方位' : ''}・點選清單可對準衛星`;
  }
  const extra = auroraHintText?.();
  if (extra) text = `${extra}・${text}`;
  const bow = view === 'sky' && !otherView() ? rainbowNote() : null;
  if (bow) text = `${bow}・${text}`;
  // 跑馬燈：文字放在內層 span 捲動；只換文字不重設動畫，速度依字數（約每秒 4 個字）
  const hint = $('hint');
  let mq = hint.firstElementChild;
  if (!mq) { mq = document.createElement('span'); mq.className = 'marquee'; hint.replaceChildren(mq); }
  if (mq.textContent !== text) {
    mq.textContent = text;
    const secs = `${Math.max(20, Math.round(text.length / 4 / 5) * 5)}s`;
    if (hint.style.getPropertyValue('--marquee-s') !== secs) hint.style.setProperty('--marquee-s', secs);
  }
  // 左下角的鏡頭高度跟著提示列的實際高度往上讓（提示列可能折成好幾行）
  const hh = `${hintOn ? $('hint').offsetHeight || 18 : 0}px`;
  if (document.body.style.getPropertyValue('--hint-h') !== hh) document.body.style.setProperty('--hint-h', hh);
}

document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.view !== view) setView(b.dataset.view);
  syncSky();
}));
$('reset').addEventListener('click', () => {
  if (skyOn()) skyView.resetLook();
  else if (lunarOn()) lunar.resetView(); // 月球視角：回到以月球中心、從太陽那側看的起始鏡頭
  else if (view === 'space') homeSpace();
  else { lookAz = 180; lookEl = HOME_LOOK_EL; camera.fov = 70; camera.updateProjectionMatrix(); }
});

let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  if (view !== 'sky' || otherView()) return;
  drag = { x: e.clientX, y: e.clientY };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const k = camera.fov / canvas.clientHeight;
  lookAz = (lookAz - (e.clientX - drag.x) * k + 360) % 360;
  lookEl = THREE.MathUtils.clamp(lookEl + (e.clientY - drag.y) * k, -5, 85);
  drag = { x: e.clientX, y: e.clientY };
});
const endDrag = () => { drag = null; };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', (e) => {
  if (view !== 'sky' || otherView()) return;
  e.preventDefault();
  // 視野最小 1°（約 70 倍，像望遠鏡，看得清楚單一星座）；每格 12%，從 70° 到 1° 約 33 格
  camera.fov = THREE.MathUtils.clamp(camera.fov * (e.deltaY > 0 ? 1.12 : 0.88), 1, 100);
  camera.updateProjectionMatrix();
}, { passive: false });

const lookDir = new THREE.Vector3(), lookTarget = new THREE.Vector3();
function aimSky() {
  skyDirection(lookAz, lookEl, lookDir);
  camera.lookAt(lookTarget.copy(camera.position).add(lookDir));
}

// 音控「東北」「西」…：仰望時（地球、月球、行星都可以）視線在 SKY_TURN_MS 內轉到那個方位，走最短的方向；
// 本來看太高（> 60°）時順便降到起始仰角，不然看天頂時分不出方位。拖曳、點天體名稱會中斷。
const SKY_TURN_MS = 1200;
const DIR_NAMES = isEn ? ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'] : ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
let skyTurn = null;
const dirName = (az) => DIR_NAMES[Math.round((((az % 360) + 360) % 360) / 45) % 8];
// 視線在 SKY_TURN_MS 內轉到方位 az、仰角 el（el 省略：維持目前的，太高時降到起始仰角）
function turnTo(az, el) {
  const t = skyOn() ? skyView : null;
  if (t) t.track = null;
  const fromAz = t ? t.lookAz : lookAz, fromEl = t ? t.lookEl : lookEl;
  skyTurn = {
    t, fromAz, dAz: ((az - fromAz + 540) % 360) - 180,
    fromEl, toEl: el ?? (fromEl > 60 ? HOME_LOOK_EL : fromEl), t0: performance.now(),
  };
}
function faceDir(az) {
  if (view !== 'sky') return null;
  turnTo(az);
  return L(`面向${dirName(az)}方（方位 ${az}°）`, `Facing ${dirName(az)} (azimuth ${az}°)`);
}
function applyTurn() {
  const tr = skyTurn;
  if (!tr) return;
  if (view !== 'sky' || Boolean(tr.t) !== skyOn() || drag || tr.t?.drag || tr.t?.track) { skyTurn = null; return; }
  const k = Math.min(1, (performance.now() - tr.t0) / SKY_TURN_MS);
  const e = 1 - (1 - k) ** 3;
  const az = (tr.fromAz + tr.dAz * e + 360) % 360, el = tr.fromEl + (tr.toEl - tr.fromEl) * e;
  if (tr.t) { tr.t.lookAz = az; tr.t.lookEl = el; } else { lookAz = az; lookEl = el; }
  if (k >= 1) skyTurn = null;
}

// HTML labels
const ndc = new THREE.Vector3();
function placeLabel(el, world, visible) {
  if (visible) {
    ndc.copy(world).project(camera);
    visible = ndc.z < 1 && Math.abs(ndc.x) < 1.05 && Math.abs(ndc.y) < 1.05;
  }
  el.style.display = visible ? '' : 'none';
  if (visible) {
    const x = ((ndc.x + 1) / 2) * canvas.clientWidth;
    const y = ((1 - ndc.y) / 2) * canvas.clientHeight;
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }
}

const ray = new THREE.Vector3();
function hiddenByEarth(point) {
  const C = camera.position;
  ray.copy(point).sub(C);
  const dist = ray.length();
  ray.divideScalar(dist);
  const b = C.dot(ray);
  const disc = b * b - (C.lengthSq() - 1);
  if (disc <= 0) return false;
  const t = -b - Math.sqrt(disc);
  return t > 0 && t < dist;
}

// 拉遠到看月球軌道時（鏡頭離地心超過 FAR_VIEW_DIST 個地球半徑），地球只剩十幾像素，
// 衛星固定大小的圓圈和名稱會擠成一團，所以隱藏（軌道線、模型照樣顯示）
const FAR_VIEW_DIST = 40;
const farView = () => view === 'space' && camera.position.length() > FAR_VIEW_DIST;

function updateLabels() {
  const far = farView();
  for (const s of sats.values()) {
    const shown = satsOn && !far && s.state && (view === 'space' ? !hiddenByEarth(s.pos) : s.state.el > 0);
    placeLabel(s.label, s.pos, Boolean(shown));
  }
  for (const { el, world } of compassLabels) placeLabel(el, world, view === 'sky');
  placeLabel(taiwanLabel, up, placeNamesOn && view === 'space' && !hiddenByEarth(up.clone().multiplyScalar(1.001)));
  if (homeLabel) {
    placeLabel(homeLabel, homePos, landmarksOn && view === 'space' && !farView() && !hiddenByEarth(homePos.clone().multiplyScalar(1.001)));
  }
  placeGridLabel();
  placeSunMoonLabels();
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  coastMaterial.resolution.set(w, h);
  renderer.getDrawingBufferSize(tailResolution.value);
  camera.aspect = w / h;
  applyPan();
  solar?.resize(w, h);
  lunar?.resize(w, h);
  skyView?.resize(w, h);
}
window.addEventListener('resize', resize);

// Simulation controls
const simToggle = $('sim-toggle'), simSpeed = $('sim-speed'), simRate = $('sim-rate');
// 倍速滑桿是對數刻度：位置 0–1000 對應 1–simMaxSpeed 倍（平常 50000，約每 213 格乘 10；太陽系模式 100 萬）。
// 取整到 2 位有效數字，顯示比較整齊
const SIM_MAX_SPEED = 50000, SOLAR_MAX_SPEED = 1e6;
let simMaxSpeed = SIM_MAX_SPEED;
const stepsPerDecade = () => 1000 / Math.log10(simMaxSpeed);
function speedFromSlider() {
  const v = 10 ** (Number(simSpeed.value) / stepsPerDecade());
  if (v < 20) return Math.max(1, Math.round(v));
  const unit = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Math.round(v / unit) * unit;
}
const sliderFor = (speed) => String(Math.round(Math.log10(speed) * stepsPerDecade()));
// 換倍速上限（滑桿位置依新的刻度重算，倍速不變；超過新上限的降到上限）
function setSimMax(max) {
  const cur = sim ? sim.speed : speedFromSlider();
  simMaxSpeed = max;
  simSpeed.setAttribute('aria-label', L(`模擬倍速（對數刻度，1–${max.toLocaleString()} 倍）`, `Simulation speed (log scale, 1–${max.toLocaleString()}×)`));
  simSpeed.value = sliderFor(Math.min(cur, max));
  if (sim && !replay && sim.speed > max) setSim(max);
}
// speed null = back to live; atMs = simulated time to start from (default: carry on from now).
function setSim(speed, atMs) {
  sim = speed == null ? null : { fromSim: atMs ?? clockMs(), fromReal: Date.now(), speed };
  const on = Boolean(sim);
  simToggle.textContent = on ? L('回到即時', 'Back to live') : L('加速模擬', 'Simulate');
  simToggle.setAttribute('aria-pressed', String(on));
  simSpeed.hidden = simRate.hidden = !on;
  simRate.textContent = `${(sim ? sim.speed : speedFromSlider()).toLocaleString()}×`;
  $('clock').classList.toggle('sim', on);
  for (const s of sats.values()) s.pathAt = -Infinity;
  tickSlow();
}
// 音控「加速／quickly／speed up」「減速／slowly／slow down」：倍速 ×2 或 ÷2（滑桿跟著動）。
// 即時模式下加速 = 開加速模擬（用滑桿的倍速）；放慢到 1 倍以下 = 回到即時。回傳結果文字給音控提示
function simStep(factor) {
  if (replay) return L('回放中，請用回放列調倍速', 'Replaying: use the replay bar to change speed');
  if (!sim) {
    if (factor < 1) return L('已經是即時', 'Already live');
    setSim(speedFromSlider());
    return `${L('加速模擬', 'Simulation')} ${sim.speed.toLocaleString()}×`;
  }
  const next = sim.speed * factor;
  if (next < 1) { setSim(null); return L('回到即時', 'Back to live'); }
  simSpeed.value = sliderFor(Math.min(simMaxSpeed, next));
  setSim(speedFromSlider());
  return `${sim.speed.toLocaleString()}×`;
}
// 音控「加速100」：直接設成那個倍速（不足 1 倍算 1，超過上限就用上限）
function simSet(speed) {
  if (replay) return L('回放中，請用回放列調倍速', 'Replaying: use the replay bar to change speed');
  const v = Math.min(simMaxSpeed, Math.max(1, speed));
  simSpeed.value = sliderFor(v);
  setSim(v);
  return `${L('加速模擬', 'Simulation')} ${v.toLocaleString()}×${speed > v ? L('（上限）', ' (max)') : ''}`;
}
simToggle.addEventListener('click', () => setSim(sim ? null : speedFromSlider()));
simSpeed.addEventListener('input', () => { if (sim) setSim(speedFromSlider()); });

// Pass predictions: computed by SGP4 in a Web Worker (passes-worker.js +
// passes.js, shared with tools/check-passes.js), so no N2YO quota is used.
const PASS_DAYS = 3;
const PASS_MIN_EL = 10;
const passWorker = new Worker('passes-worker.js');
let passJob = 0, passBusy = false, passDirtyAt = 0, passFrom = null;
let passResults = [], passError = null, passKey = '', passTab = false;

function markPassesDirty() { if (!passDirtyAt) passDirtyAt = Date.now(); }

passWorker.onmessage = (e) => {
  passBusy = false;
  if (e.data.job !== passJob) return;
  passFrom = e.data.fromMs;
  passResults = e.data.results;
  passError = null;
  passKey = '';
  renderPasses();
};
passWorker.onerror = (e) => {
  e.preventDefault();
  passBusy = false;
  passError = L('過境預報計算失敗（需要網路載入 satellite.js）', 'Pass prediction failed (needs internet to load satellite.js)');
  passKey = '';
  renderPasses();
};

function updatePasses() {
  const now = clockMs();
  // Keep at least two days ahead, and recompute after the clock jumps backwards.
  if (passFrom !== null && (now > passFrom + 864e5 || now < passFrom - 60e3)) markPassesDirty();
  // Short debounce: TLEs for several satellites arrive one after another at start-up.
  if (passDirtyAt && !passBusy && Date.now() - passDirtyAt > 800) {
    passDirtyAt = 0;
    passBusy = true;
    passWorker.postMessage({
      job: ++passJob,
      sats: [...sats.values()].filter((s) => s.tle).map((s) => ({ id: s.id, ...s.tle })),
      observer, fromMs: now, toMs: now + PASS_DAYS * 864e5, minEl: PASS_MIN_EL,
    });
  }
  renderPasses();
}

const passDate = new Intl.DateTimeFormat(L('zh-TW', 'en-US'), { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' });
const passWeekday = new Intl.DateTimeFormat(L('zh-TW', 'en-US'), { timeZone: 'Asia/Taipei', weekday: 'short' });
const taipeiDay = (ms) => Math.floor((ms + 8 * 3600e3) / 864e5); // Taiwan has no DST
function dayHeading(ms, now) {
  const rel = (isEn ? ['Today', 'Tomorrow', ''] : ['今天', '明天', '後天'])[taipeiDay(ms) - taipeiDay(now)] || '';
  return `${rel} ${passDate.format(ms)} ${passWeekday.format(ms)}`.trim();
}
const passTime = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function passRow(s, cls, maxText) {
  const el = document.createElement('li');
  el.className = `pass ${cls}`;
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = COLORS[s.colorIndex];
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = s.name;
  const max = document.createElement('span');
  max.className = 'max';
  max.textContent = maxText;
  const sub = document.createElement('span');
  sub.className = 'sub';
  const badges = document.createElement('span');
  badges.className = 'sub badges';
  el.append(dot, name, max, sub, badges);
  return { el, sub, badges, max };
}
function badge(cls, text) {
  const b = document.createElement('span');
  b.className = `badge ${cls}`;
  b.textContent = text;
  return b;
}

function renderPasses() {
  if (!passTab) return;
  const now = clockMs();
  const visibleOnly = $('visible-only').checked;
  const geo = [], items = [];
  for (const r of passResults) {
    const s = sats.get(r.id);
    if (!s) continue;
    if (r.geo) { if (r.el > 0) geo.push({ s, r }); continue; }
    for (const p of r.passes) {
      if (p.end > now && (!visibleOnly || p.visible)) items.push({ s, p, live: p.start <= now });
    }
  }
  items.sort((a, b) => a.p.start - b.p.start);
  const noTle = [...sats.values()].filter((s) => !s.tle).length;

  // Rebuild only when something visible changed, so hover and clicks are not disturbed.
  const key = [taipeiDay(now), visibleOnly, passBusy, passError, noTle, ...geo.map(({ s }) => s.id + s.name),
    ...items.map(({ s, p, live }) => `${s.id}:${s.name}:${p.start}:${live}`)].join('|');
  if (key === passKey) return;
  passKey = key;

  $('pass-status').textContent = passError
    || (passBusy && !passResults.length ? L('計算中…', 'Computing…')
      : isEn ? `${items.length} ${visibleOnly ? 'naked-eye ' : ''}passes${noTle ? ` (${noTle} without orbit data yet)` : ''}`
        : `共 ${items.length} 次${visibleOnly ? '肉眼可見的' : ''}過境${noTle ? `（${noTle} 顆還沒有軌道資料）` : ''}`);

  const list = $('passes');
  list.replaceChildren();
  for (const { s, r } of geo) {
    const row = passRow(s, 'geo', `${L('仰角', 'El')} ${r.el.toFixed(0)}°`);
    row.sub.textContent = `${L('同步衛星，一直在天上 · 方位', 'Geostationary, always up · Az')} ${r.az.toFixed(0)}° ${compassName(r.az)}`;
    list.append(row.el);
  }
  let day = null;
  for (const { s, p, live } of items) {
    const heading = dayHeading(p.start, now);
    if (heading !== day) {
      day = heading;
      const h = document.createElement('li');
      h.className = 'day';
      h.textContent = heading;
      list.append(h);
    }
    const row = passRow(s, live ? 'now' : '', `${L('最高', 'Max')} ${p.maxEl.toFixed(0)}°`);
    row.sub.textContent = `${passTime.format(p.start)}–${passTime.format(p.end)} · `
      + `${compassName(p.startAz)} → ${compassName(p.endAz)} · ${Math.max(1, Math.round((p.end - p.start) / 60e3))} ${L('分鐘', 'min')}`;
    if (live) row.badges.append(badge('live', L('過境中', 'Passing now')));
    if (p.visible) {
      row.badges.append(badge('vis', `${L('肉眼可見', 'Visible')} ${passTime.format(p.visStart)}–${passTime.format(p.visEnd)}`));
    }
    row.el.tabIndex = 0;
    row.el.title = L('從過境前 1 分鐘開始模擬', 'Simulate from 1 minute before the pass');
    const go = () => simulatePass(s.id, p.start);
    row.el.addEventListener('click', go);
    row.el.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    list.append(row.el);
  }
}

function simulatePass(id, startMs) {
  replay = null; // 點過境預報就離開回放，改成一般的加速模擬
  showReplayBar(false);
  setSim(speedFromSlider(), startMs - 60e3);
  const ms = clockMs();
  for (const s of sats.values()) updateSat(s, ms); // so select() frames the new position
  if (selectedId !== id) select(id);
}

function setTab(name) {
  passTab = name === 'passes';
  $('tab-list').hidden = passTab;
  $('tab-passes').hidden = !passTab;
  document.querySelectorAll('[data-tab]').forEach((b) => {
    const on = b.dataset.tab === name;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  passKey = '';
  renderPasses();
}
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
$('visible-only').addEventListener('change', () => { passKey = ''; renderPasses(); });

// 太陽方向（日夜分界、模型光照、地影、太陽圖示都用它）。每幀更新：加速模擬時太陽在地球固定座標裡
// 一天繞一圈，只在 tickSlow（每 250 毫秒）更新的話，1000 倍時每次跳 1°，開地球自轉時還會跟著鏡頭前後抖
function updateSun(ms) {
  const sun = subsolarPoint(ms);
  geoToVec(sun.lat, sun.lng, 0, earthUniforms.sunDir.value).normalize();
  sunLight.position.copy(earthUniforms.sunDir.value).multiplyScalar(50);
}

function tickSlow() {
  const nowMs = clockMs();
  updateSun(nowMs);
  $('clock').textContent = new Date(nowMs).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  // 軌道線每 30 秒（模擬時間）重算；高倍速時改成約每 0.15 秒真實時間一次，1000 倍時才不會每一幀都重算
  const pathEvery = Math.max(30000, (sim ? sim.speed : 1) * 150);
  // 太陽系模式看不到地球畫面，而且倍速可到 100 萬：軌道線、過境預報、回放資料都先不算，回到地球畫面時再算
  const earthShown = !otherView();
  for (const s of sats.values()) {
    if (earthShown && orbitsOn && Math.abs(nowMs - s.pathAt) >= pathEvery) { updatePath(s, nowMs); s.pathAt = nowMs; }
  }
  refreshList();
  updateHint();
  poll();
  if (earthShown) updatePasses();
  updateReplay();
  if (earthShown) applyHistory();
  renderStarlinkInfo();
  renderCloudInfo();
  renderWeatherInfo();
  renderSunMoonInfo();
  if (lunarOn()) renderLunarList();
}

// Starlink layer: off by default; the choice is remembered in this browser.
const starlink = new StarlinkLayer(scene);
const STARLINK_KEY = 'starlink-enabled';
function setStarlink(on) {
  if (on) starlink.enable(); else starlink.disable();
  starlinkWant = undefined; // 重新決定要用哪一份資料
  $('starlink-toggle').setAttribute('aria-pressed', String(on));
  updateReplayButton();
  $('starlink-info').hidden = !on;
  try { localStorage.setItem(STARLINK_KEY, on ? '1' : '0'); } catch { /* optional */ }
  renderStarlinkInfo();
}
function renderStarlinkInfo() {
  if (!starlink.enabled) return;
  const text = starlink.status
    || L(`${starlink.count.toLocaleString()} 顆 · 台灣地平線上 ${starlink.above.toLocaleString()} 顆`, `${starlink.count.toLocaleString()} satellites · ${starlink.above.toLocaleString()} above Taiwan's horizon`);
  if ($('starlink-info').textContent !== text) $('starlink-info').textContent = text;
}
$('starlink-toggle').addEventListener('click', () => setStarlink(!starlink.enabled));

// 氣象署衛星雲圖：預設關閉，開關記在這個瀏覽器。雲圖是即時觀測；加速模擬到最新觀測之後，
// FORECAST_MAX_HOURS 小時內用雲的移動外推（clouds.js），再久就不隨模擬變化。
const clouds = new CloudLayer(scene, earthUniforms.sunDir);
const CLOUDS_KEY = 'clouds-enabled';
function setClouds(on) {
  if (on) clouds.enable(); else clouds.disable();
  $('clouds-toggle').setAttribute('aria-pressed', String(on));
  updateReplayButton();
  $('clouds-info').hidden = !on;
  try { localStorage.setItem(CLOUDS_KEY, on ? '1' : '0'); } catch { /* optional */ }
  renderCloudInfo();
}
// 模擬時間和雲圖觀測時間差超過這麼多，雲就調淡並註明，避免被當成那個時刻的天氣
const CLOUDS_STALE_MS = 3600e3;
function renderCloudInfo() {
  if (!clouds.enabled) return;
  let text = clouds.status;
  let stale = false;
  if (!text && clouds.obsTime) {
    const hm = clouds.obsTime.toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' });
    const fc = clouds.forecastHours;
    stale = !fc && Math.abs(clockMs() - clouds.obsTime.getTime()) > CLOUDS_STALE_MS;
    if (fc) {
      text = L(`雲圖外推 +${Math.round(fc * 60)} 分鐘（由 ${hm} 觀測和 ${clouds.flow.gapMin} 分鐘前的移動推算，僅供參考）`, `Clouds extrapolated +${Math.round(fc * 60)} min (from the ${hm} image and motion over the previous ${clouds.flow.gapMin} min; rough guide only)`);
    } else if (stale) {
      text = L(`雲圖為 ${hm} 的觀測，不隨模擬變化`, `Clouds observed at ${hm}; not simulated`);
    } else if (sim) {
      text = L(`雲圖 ${hm}`, `Clouds ${hm}`);
    } else {
      const ago = Math.max(0, Math.round((Date.now() - clouds.obsTime.getTime()) / 60000));
      text = L(`觀測 ${hm}（${ago} 分鐘前）`, `Observed ${hm} (${ago} min ago)`);
    }
  }
  // 外推越久越不準，慢慢調淡（3 小時時 0.55）
  clouds.uniforms.opacity.value = stale ? 0.3 : 1 - 0.45 * (clouds.forecastHours / FORECAST_MAX_HOURS);
  $('clouds-info').classList.toggle('stale', stale);
  $('clouds-info').classList.toggle('forecast', clouds.forecastHours > 0);
  if ($('clouds-info').textContent !== text) $('clouds-info').textContent = text;
}
$('clouds-toggle').addEventListener('click', () => setClouds(!clouds.enabled));

// 溫度／風圖層：氣象署測站觀測。回放（模擬到過去）時用伺服器收集的 weather-history；
// 沒有那時候的資料、時間差太多就調淡並註明。
const weather = new WeatherLayer(scene, camera, renderer);
const WEATHER_KEY = 'weather-enabled';
function setWeather(on) {
  if (on) weather.enable(); else weather.disable();
  $('weather-toggle').setAttribute('aria-pressed', String(on));
  $('weather-info').hidden = $('weather-legend').hidden = !on;
  updateReplayButton();
  try { localStorage.setItem(WEATHER_KEY, on ? '1' : '0'); } catch { /* optional */ }
  renderWeatherInfo();
}
function renderWeatherInfo() {
  if (!weather.enabled) return;
  let text = weather.status;
  let stale = false;
  if (!text && weather.obsTime) {
    const hm = weather.obsTime.toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' });
    stale = Math.abs(clockMs() - weather.obsTime.getTime()) > CLOUDS_STALE_MS;
    const { lo, hi, windy } = weather.summary();
    const range = lo ? ` · ${lo.temp.toFixed(1)}～${hi.temp.toFixed(1)}°C` : '';
    const wind = windy ? (isEn ? ` · max wind ${windy.wspd.toFixed(1)} m/s (${windy.name} station)` : ` · 最大風 ${windy.wspd.toFixed(1)} m/s（${windy.county ? `${windy.county} ` : ''}${windy.name}站）`) : '';
    text = stale ? L(`測站 ${hm} 的觀測，不隨模擬變化`, `Stations observed at ${hm}; not simulated`) : `${L('測站', 'Stations')} ${hm}${range}${wind}`;
  }
  weather.opacity = stale ? 0.3 : 1;
  $('weather-info').classList.toggle('stale', stale);
  if ($('weather-info').textContent !== text) $('weather-info').textContent = text;
}
$('weather-toggle').addEventListener('click', () => {
  const on = !weather.enabled;
  setWeather(on);
  if (on) flyTo(up, WEATHER_HOME_KM); // 開啟時以台灣為中心、從 800 km 俯瞰全部測站
});

// 開著溫度／風時，點地球上的一個位置（或測站）→ 以那裡為中心飛到 WEATHER_CLICK_KM；
// 已經比那更低就保持高度只移動中心，讓使用者自己繼續拉近。拖曳（移動超過 5 像素）不算點擊。
const WEATHER_HOME_KM = 800, WEATHER_CLICK_KM = 80;
const clickRay = new THREE.Raycaster();
const clickNdc = new THREE.Vector2();
const earthSphere = new THREE.Sphere(new THREE.Vector3(), 1);
function earthPointAt(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  clickNdc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  clickRay.setFromCamera(clickNdc, camera);
  return clickRay.ray.intersectSphere(earthSphere, new THREE.Vector3());
}
let weatherDown = null;
canvas.addEventListener('pointerdown', (e) => {
  weatherDown = e.button === 0 && !e.shiftKey ? { x: e.clientX, y: e.clientY } : null;
});
canvas.addEventListener('pointerup', (e) => {
  const down = weatherDown;
  weatherDown = null;
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
  if (!weather.enabled || view !== 'space' || otherView()) return;
  const st = weather.pick(e.clientX, e.clientY);
  const target = st ? geoToVec(st.lat, st.lon, 0) : earthPointAt(e.clientX, e.clientY);
  if (!target) return;
  const altKm = (camera.position.length() - 1) * EARTH_KM;
  flyTo(target, Math.min(altKm, WEATHER_CLICK_KM));
});

// 滑鼠停在測站上：顯示測站名稱和觀測資料
const stationTip = document.createElement('div');
stationTip.id = 'station-tip';
stationTip.className = 'map-tip';
stationTip.hidden = true;
document.body.append(stationTip);
const has = (v) => v !== null && v !== undefined;
const fmtVal = (v, digits, unit) => (has(v) ? `${v.toFixed(digits)}${unit}` : null);
function showStationTip(st, x, y) {
  const head = document.createElement('div');
  head.className = 'tip-head';
  const title = document.createElement('strong');
  title.textContent = st.name ? L(`${st.name}站`, `${st.name} station`) : st.id;
  head.append(title);
  if (st.county) {
    const county = document.createElement('span');
    county.className = 'tip-kind';
    county.textContent = st.county;
    head.append(county);
  }
  const lines = [];
  const temp = fmtVal(st.temp, 1, '°C'), hum = fmtVal(st.hum, 0, '%');
  if (temp || hum) lines.push([temp && `${L('氣溫', 'Temp')} ${temp}`, hum && `${L('濕度', 'Humidity')} ${hum}`].filter(Boolean).join('　'));
  if (has(st.wspd)) {
    const from = has(st.wdir) && st.wspd > 0 ? L(`${compassName(st.wdir)}風（從 ${Math.round(st.wdir)}° 吹來）`, `Wind from ${compassName(st.wdir)} (${Math.round(st.wdir)}°)`) : L('無風', 'Calm');
    const gust = fmtVal(st.gust, 1, ' m/s');
    lines.push(`${from} ${st.wspd.toFixed(1)} m/s${gust ? L(`，陣風 ${gust}`, `, gusts ${gust}`) : ''}`);
  }
  const pres = fmtVal(st.pres, 1, ' hPa'), rain = fmtVal(st.rain, 1, ' mm');
  if (pres || rain) lines.push([pres && `${L('氣壓', 'Pressure')} ${pres}`, rain && `${L('今日雨量', 'Rain today')} ${rain}`].filter(Boolean).join('　'));
  if (st.wx) lines.push(`${L('天氣：', 'Weather: ')}${st.wx}`);
  const body = lines.map((t) => { const el = document.createElement('p'); el.textContent = t; return el; });
  const facts = document.createElement('div');
  facts.className = 'tip-facts';
  const when = st.t ? new Date(st.t).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }) : null;
  facts.textContent = [when && `${L('觀測', 'Observed')} ${when}`, has(st.alt) && `${L('海拔', 'Elevation')} ${Math.round(st.alt)} m`, `${L('站號', 'Station')} ${st.id}`]
    .filter(Boolean).join(' · ');
  stationTip.replaceChildren(head, ...body, facts);
  stationTip.hidden = false;
  // 放在游標右下，超出畫面就翻到另一邊
  const w = stationTip.offsetWidth, h = stationTip.offsetHeight;
  stationTip.style.left = `${x + 16 + w > innerWidth ? x - 16 - w : x + 16}px`;
  stationTip.style.top = `${Math.max(8, y + 16 + h > innerHeight ? y - 16 - h : y + 16)}px`;
}
let hoverStation = null, hoverXY = null, tipXY = null;
canvas.addEventListener('pointermove', (e) => { hoverXY = e.buttons ? null : { x: e.clientX, y: e.clientY }; });
canvas.addEventListener('pointerleave', () => { hoverXY = null; });
// 每幀呼叫：鏡頭飛行、回放換時間時，游標下的測站和資料也會變，不能只在滑鼠移動時判斷
function updateStationTip() {
  const st = hoverXY && weather.enabled && view === 'space' && !otherView() ? weather.pick(hoverXY.x, hoverXY.y) : null;
  const cursor = st ? 'pointer' : '';
  if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  if (!st) {
    if (hoverStation) { stationTip.hidden = true; hoverStation = null; }
    return;
  }
  if (st !== hoverStation || tipXY !== hoverXY) {
    hoverStation = st;
    tipXY = hoverXY;
    showStationTip(st, hoverXY.x, hoverXY.y);
  }
}

// 經緯線：每 15° 一條虛線，赤道和本初子午線較亮。半徑比雲球（1.006）高一點，開雲圖時也看得到；
// 有深度測試，地球背面的線會被擋住。預設關閉，開關記在這個瀏覽器。
const GRID_KEY = 'graticule-enabled';
const GRID_STEP = 15;
const TROPIC_LAT = 23.436; // 黃赤交角（2026 年約 23.436°）
const EQUATOR_COLOR = 0xff7a7a, TROPIC_COLOR = 0xffb347;
const graticule = (() => {
  const g = new THREE.Group();
  const R_KM = 0.008 * EARTH_KM;
  const dashed = (points, strong, color) => {
    const l = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineDashedMaterial({
        color: color ?? (strong ? 0xd6e4f5 : 0x8fa6c4), transparent: true, opacity: color ? 0.9 : strong ? 0.75 : 0.45,
        dashSize: 0.025, gapSize: 0.018, depthWrite: false,
      }),
    );
    l.computeLineDistances();
    l.renderOrder = 2;
    l.userData.baseColor = l.material.color.getHex();
    l.userData.baseOpacity = l.material.opacity;
    return l;
  };
  for (let lat = -90 + GRID_STEP; lat < 90; lat += GRID_STEP) {
    const ring = [];
    for (let lng = -180; lng <= 180; lng += 2) ring.push(geoToVec(lat, lng, R_KM));
    const l = dashed(ring, lat === 0, lat === 0 ? EQUATOR_COLOR : undefined);
    l.userData.lat = lat;
    g.add(l);
  }
  // 北回歸線、南回歸線（太陽直射的最北、最南緯度 = 黃赤交角）
  for (const lat of [TROPIC_LAT, -TROPIC_LAT]) {
    const ring = [];
    for (let lng = -180; lng <= 180; lng += 2) ring.push(geoToVec(lat, lng, R_KM));
    const l = dashed(ring, true, TROPIC_COLOR);
    l.userData.lat = lat;
    g.add(l);
  }
  for (let lng = -180; lng < 180; lng += GRID_STEP) {
    const arc = [];
    for (let lat = -90; lat <= 90; lat += 2) arc.push(geoToVec(lat, lng, R_KM));
    const l = dashed(arc, lng === 0);
    l.userData.lng = lng;
    g.add(l);
  }
  g.userData.radius = 1 + R_KM / EARTH_KM;
  g.visible = false;
  scene.add(g);
  return g;
})();
// 點到經緯線時，在點的位置顯示它的度數，並把那條線標亮（再點空白處或關掉經緯線就消失）
const GRID_PICK_PX = 12; // 點的位置離線多近（像素）才算點到
const gridLabel = makeLabel('grid', '');
let gridPick = null; // { line, world }

function gridName(line) {
  const { lat, lng } = line.userData;
  if (lat === TROPIC_LAT) return L(`北回歸線 北緯 ${TROPIC_LAT.toFixed(2)}°`, `Tropic of Cancer ${TROPIC_LAT.toFixed(2)}°N`);
  if (lat === -TROPIC_LAT) return L(`南回歸線 南緯 ${TROPIC_LAT.toFixed(2)}°`, `Tropic of Capricorn ${TROPIC_LAT.toFixed(2)}°S`);
  if (lat !== undefined) return lat === 0 ? L('赤道 0°', 'Equator 0°') : isEn ? `${Math.abs(lat)}°${lat > 0 ? 'N' : 'S'}` : `${lat > 0 ? '北緯' : '南緯'} ${Math.abs(lat)}°`;
  if (lng === 0) return L('本初子午線 0°', 'Prime meridian 0°');
  if (Math.abs(lng) === 180) return L('經度 180°', 'Longitude 180°');
  return isEn ? `${Math.abs(lng)}°${lng > 0 ? 'E' : 'W'}` : `${lng > 0 ? '東經' : '西經'} ${Math.abs(lng)}°`;
}

function setGridPick(pick) {
  if (gridPick) {
    const m = gridPick.line.material;
    m.color.setHex(gridPick.line.userData.baseColor);
    m.opacity = gridPick.line.userData.baseOpacity;
  }
  gridPick = pick;
  if (pick) {
    pick.line.material.color.set(0xf5c451);
    pick.line.material.opacity = 1;
    gridLabel.textContent = gridName(pick.line);
  } else gridLabel.style.display = 'none';
}

const gridRay = new THREE.Raycaster();
const gridSphere = new THREE.Sphere(new THREE.Vector3(), 1);
const pickNdc = new THREE.Vector2();
function toScreen(world) {
  const p = world.clone().project(camera);
  return { x: ((p.x + 1) / 2) * canvas.clientWidth, y: ((1 - p.y) / 2) * canvas.clientHeight };
}

function pickGrid(clientX, clientY) {
  if (!graticule.visible) return null;
  const rect = canvas.getBoundingClientRect();
  const px = clientX - rect.left, py = clientY - rect.top;
  pickNdc.set((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1);
  gridRay.setFromCamera(pickNdc, camera);
  gridSphere.radius = graticule.userData.radius;
  const hit = gridRay.ray.intersectSphere(gridSphere, new THREE.Vector3());
  if (!hit) return null;
  const lat = Math.asin(THREE.MathUtils.clamp(hit.y / hit.length(), -1, 1)) / DEG;
  const lng = Math.atan2(-hit.z, hit.x) / DEG;
  const altKm = (gridSphere.radius - 1) * EARTH_KM;
  // 最近的緯線和經線各取一個點，看哪個在畫面上離點的位置最近
  const candidates = [];
  const latLine = Math.round(lat / GRID_STEP) * GRID_STEP;
  if (Math.abs(latLine) < 90) candidates.push({ key: 'lat', v: latLine, world: geoToVec(latLine, lng, altKm) });
  for (const t of [TROPIC_LAT, -TROPIC_LAT]) candidates.push({ key: 'lat', v: t, world: geoToVec(t, lng, altKm) });
  let lngLine = Math.round(lng / GRID_STEP) * GRID_STEP;
  if (lngLine === 180) lngLine = -180;
  candidates.push({ key: 'lng', v: lngLine, world: geoToVec(lat, lngLine, altKm) });
  let best = null;
  for (const c of candidates) {
    const s = toScreen(c.world);
    const d = Math.hypot(s.x - px, s.y - py);
    if (d <= GRID_PICK_PX && (!best || d < best.d)) best = { ...c, d };
  }
  if (!best) return null;
  const line = graticule.children.find((l) => l.userData[best.key] === best.v);
  return line ? { line, world: best.world } : null;
}

// 拖曳旋轉不算點擊：按下到放開移動不超過 5 像素才算
let gridDown = null;
canvas.addEventListener('pointerdown', (e) => { gridDown = e.button === 0 && !e.shiftKey && !otherView() ? { x: e.clientX, y: e.clientY } : null; });
canvas.addEventListener('pointerup', (e) => {
  if (!gridDown || Math.hypot(e.clientX - gridDown.x, e.clientY - gridDown.y) > 5) return;
  gridDown = null;
  if (graticule.visible) setGridPick(pickGrid(e.clientX, e.clientY));
});

// updateLabels 每幀呼叫
function placeGridLabel() {
  if (!gridPick) return;
  const hidden = view === 'space' && hiddenByEarth(gridPick.world);
  placeLabel(gridLabel, gridPick.world, graticule.visible && !hidden);
}

function setGraticule(on) {
  graticule.visible = on;
  if (!on) setGridPick(null);
  $('grid-toggle').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem(GRID_KEY, on ? '1' : '0'); } catch { /* optional */ }
}
$('grid-toggle').addEventListener('click', () => setGraticule(!graticule.visible));
function setAltAz(on) {
  altAzOn = on;
  for (const l of altAzLines) l.visible = on;
  skyView?.setAltAz(on); // 月球、行星表面的仰望也一起
  $('altaz-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(ALTAZ_KEY, on);
  updateHint();
}
$('altaz-toggle').addEventListener('click', () => setAltAz(!altAzOn));
function setHorizon(on) {
  horizonOn = on;
  if (horizonLine) horizonLine.visible = on;
  skyView?.setHorizon(on);
  $('horizon-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(HORIZON_KEY, on);
  updateHint();
}
$('horizon-toggle').addEventListener('click', () => setHorizon(!horizonOn));

// 「軌道」「邊框」「地標」開關，記在 localStorage（'0' = 關），網址 ?orbits=0、?borders=0、?landmarks=0 也能關
function saveToggle(key, on) { try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* optional */ } }
function loadToggle(key, param) {
  if (new URLSearchParams(location.search).get(param) === '0') return false;
  try { return localStorage.getItem(key) !== '0'; } catch { return true; }
}
// 軌道：每顆衛星的軌道線和尾巴（關掉時也不再重算軌道線）、月球軌道、太陽系的行星和月球軌道、繞月衛星軌道
const ORBITS_KEY = 'orbits-enabled';
function setOrbits(on) {
  orbitsOn = on;
  for (const s of sats.values()) {
    s.path.visible = on;
    if (on) s.pathAt = -Infinity; // 關著的時候沒有重算，打開時馬上重畫
    else s.tail.visible = false;
  }
  sunMoon.showOrbits = on;
  if (solar) solar.showOrbits = on;
  if (lunar) lunar.showOrbits = on;
  $('orbits-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(ORBITS_KEY, on);
}
$('orbits-toggle').addEventListener('click', () => setOrbits(!orbitsOn));
// 人造衛星：追蹤清單的衛星（模型、名稱、軌道、尾巴、連線）、星鏈、繞月衛星。關掉時位置照樣算，清單照常更新
const SATS_KEY = 'sats-enabled';
function setSats(on) {
  satsOn = on;
  if (lunar) lunar.showSats = on;
  $('sats-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(SATS_KEY, on);
}
$('sats-toggle').addEventListener('click', () => setSats(!satsOn));
// 邊框：台灣的海岸線（青色）
const BORDERS_KEY = 'borders-enabled';
function setBorders(on) {
  bordersOn = on;
  if (!on) taiwanGroup.visible = false; // 打開時由 adjustSpaceCamera() 依高度決定
  $('borders-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(BORDERS_KEY, on);
}
$('borders-toggle').addEventListener('click', () => setBorders(!bordersOn));
// 地標：My Home 水滴圖標
const LANDMARKS_KEY = 'landmarks-enabled';
function setLandmarks(on) {
  landmarksOn = on;
  $('landmarks-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(LANDMARKS_KEY, on);
}
// 按「地標」= 音控的 My Home；已經在家時再按才關掉圖標。音控「地標開／關」（合成的點擊）只開關圖標
$('landmarks-toggle').addEventListener('click', (e) => {
  if (!e.isTrusted || (landmarksOn && atHome()) || !goHome()) setLandmarks(!landmarksOn);
});
// 地名：「台灣」和 My Home 的文字（水滴圖標由「地標」控制）
const PLACE_NAMES_KEY = 'place-names-enabled';
function setPlaceNames(on) {
  placeNamesOn = on;
  homeLabel?.classList.toggle('no-name', !on);
  $('names-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(PLACE_NAMES_KEY, on);
}
$('names-toggle').addEventListener('click', () => setPlaceNames(!placeNamesOn));
// 光影增強：地球（含台灣圖塊）、地球畫面的月亮、月球視角的月球和地球。預設關
const SHADE_KEY = 'shade-boost';
let shadeBoost = false;
function setShadeBoost(on) {
  shadeBoost = on;
  earthUniforms.boost.value = on ? 1 : 0;
  sunMoon.setBoost(on);
  lunar?.setBoost(on);
  $('shade-toggle').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem(SHADE_KEY, on ? '1' : '0'); } catch { /* optional */ }
}
$('shade-toggle').addEventListener('click', () => setShadeBoost(!shadeBoost));
// 銀河：星空背景的銀河照片和沿銀道的暗星點（真實的星星不受影響）。預設開，畫星座時可以關掉比較清楚
const MILKY_WAY_KEY = 'milkyway-enabled';
let milkyWayOn = true;
function setMilkyWayOn(on) {
  milkyWayOn = on;
  setMilkyWay(on);
  $('milkyway-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(MILKY_WAY_KEY, on);
}
$('milkyway-toggle').addEventListener('click', () => setMilkyWayOn(!milkyWayOn));

// 跑馬燈：畫面最下面的提示列（預設開，網址 ?hint=0 關）。音控說「跑馬燈關」「念跑馬燈」（voice.js）
const HINT_KEY = 'hint-enabled';
let hintOn = true;
function setHintOn(on) {
  hintOn = on;
  document.body.classList.toggle('hint-off', !on);
  $('hint-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(HINT_KEY, on);
  updateHint(); // 鏡頭高度跟著往下／往上
}
$('hint-toggle').addEventListener('click', () => setHintOn(!hintOn));

// 滑鼠游標：關掉時在畫面上隱藏（錄影、截圖、展示用；style.css 的 body.cursor-off），側欄和清單上照樣顯示才按得回來。
// 預設開，網址 ?cursor=0 關。音控說「游標關」「游標開」
const CURSOR_KEY = 'cursor-enabled';
let cursorOn = true;
function setCursorOn(on) {
  cursorOn = on;
  document.body.classList.toggle('cursor-off', !on);
  document.body.classList.remove('cursor-peek'); // 剛關掉時游標在按鈕上也要馬上消失
  $('cursor-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(CURSOR_KEY, on);
}
$('cursor-toggle').addEventListener('click', () => setCursorOn(!cursorOn));
for (const el of [$('bar'), $('panel')]) {
  el.addEventListener('pointerenter', () => document.body.classList.add('cursor-peek'));
  el.addEventListener('pointerleave', () => document.body.classList.remove('cursor-peek'));
}

// 星座：全天 88 星座的連線和名稱（constellations.js），黃道 12 星座有霓虹效果；滑鼠停在名稱上看說明
// （黃道星座註明月份和占星的個性特質）。所有畫面（地球、月球、太陽系、仰望）都有。預設關
const CONST_KEY = 'constellations-enabled';
let constOn = false;
let constHover = null; // 滑鼠停著的星座名稱（名稱被藏起來時說明也要關）
const constLayer = $('const-labels');
const constEls = []; // 和 constellationLabels() 同順序的 <span>
const constTip = document.createElement('div');
constTip.id = 'const-tip';
constTip.className = 'map-tip';
constTip.hidden = true;
document.body.append(constTip);
function setConstOn(on) {
  constOn = on;
  setConstellations(on);
  constLayer.hidden = !on;
  if (!on) constTip.hidden = true;
  $('const-toggle').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem(CONST_KEY, on ? '1' : '0'); } catch { /* optional */ }
}
$('const-toggle').addEventListener('click', () => setConstOn(!constOn));
function constLabelEl(c) {
  const el = document.createElement('span');
  el.className = 'const-label';
  el.textContent = isEn ? (c.part ? `${c.en} (tail)` : c.en) : (c.part ? `${c.zh}（尾）` : c.zh);
  if (c.zodiac) {
    el.classList.add('zodiac');
    el.style.setProperty('--neon', `hsl(${Math.round(c.zodiac.hue * 360)} 100% 65%)`);
  }
  el.addEventListener('pointerenter', () => { constHover = el; showConstTip(c, el); });
  el.addEventListener('pointerleave', () => { constHover = null; constTip.hidden = true; });
  constLayer.append(el);
  return el;
}
function showConstTip(c, el) {
  const z = c.zodiac;
  const ze = isEn && ZODIAC_EN[c.id];
  const head = document.createElement('div');
  head.className = 'tip-head';
  const title = document.createElement('strong');
  title.textContent = isEn ? (c.en === c.la ? c.en : `${c.en} (${c.la})`) : `${c.zh} ${c.la}`;
  const kind = document.createElement('span');
  kind.className = 'tip-kind';
  kind.textContent = z ? L('黃道 12 星座', 'Zodiac') : (isEn ? c.zh : c.en);
  head.append(title, kind);
  const parts = [head];
  const p = (text, cls) => { const e = document.createElement('p'); e.textContent = text; if (cls) e.className = cls; parts.push(e); };
  if (z) {
    p(isEn ? `Dates: ${z.dates} (sun sign ${ze[0]})` : `月份：${z.dates}（太陽星座「${z.sign}」）`, 'tip-month');
    p(isEn ? `Traits: ${ze[1]}` : `個性特質：${z.traits}`, 'tip-traits');
  }
  p(isEn ? (ze?.[2] || CONST_TEXT_EN[c.id] || 'One of the 88 constellations.') : (z?.text || CONST_TEXT[c.id] || '全天 88 個星座之一。'));
  const facts = document.createElement('div');
  facts.className = 'tip-facts';
  facts.textContent = z
    ? L('個性特質是占星的說法；因為歲差，太陽實際經過這個星座的日期大約晚一個月',
      'Traits are astrology, not science; because of precession the Sun actually passes this constellation about a month later')
    : L(`中心 赤經 ${(c.c[0] / 15).toFixed(1)}h · 赤緯 ${c.c[1] > 0 ? '+' : ''}${Math.round(c.c[1])}°`,
      `Center RA ${(c.c[0] / 15).toFixed(1)}h · Dec ${c.c[1] > 0 ? '+' : ''}${Math.round(c.c[1])}°`);
  parts.push(facts);
  constTip.replaceChildren(...parts);
  constTip.hidden = false;
  const r = el.getBoundingClientRect();
  const w = constTip.offsetWidth, h = constTip.offsetHeight;
  constTip.style.left = `${r.right + 12 + w > innerWidth ? r.left - 12 - w : r.right + 12}px`;
  constTip.style.top = `${Math.min(Math.max(8, r.top - 8), innerHeight - h - 8)}px`;
}
// 目前畫面用的星空、鏡頭；zenith = 地面仰望時的天頂（地平線下的名稱不顯示）、occluder = 擋住星空的球（半徑，球心在原點）
function activeSky() {
  if (skyOn()) return { group: skyView.stars, cam: skyView.camera, zenith: skyView.up };
  if (lunarOn()) return { group: lunar.stars, cam: lunar.camera, occluder: 1 };
  if (solarOn()) return { group: solar.stars, cam: solar.camera };
  return { group: stars, cam: camera, zenith: view === 'sky' ? up : null, occluder: view === 'space' ? 1 : 0 };
}
const constDir = new THREE.Vector3(), constFwd = new THREE.Vector3(), constNdc = new THREE.Vector3();
// 每幀呼叫（render 之前）：霓虹動畫、名稱標籤位置
function renderConstellations() {
  if (!constOn) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  updateConstellations(performance.now() / 1000, w, h);
  const { group, cam, zenith, occluder } = activeSky();
  const lines = group.userData.constellations;
  const list = constellationLabels();
  while (constEls.length < list.length) constEls.push(constLabelEl(list[constEls.length]));
  const show = Boolean(lines?.visible);
  cam.getWorldDirection(constFwd);
  const p = cam.position;
  list.forEach((c, i) => {
    const el = constEls[i];
    let ok = show;
    if (ok) {
      constDir.copy(c.dir).applyQuaternion(group.quaternion);
      ok = constDir.dot(constFwd) > 0.05 && (!zenith || constDir.dot(zenith) > 0.02);
      if (ok && occluder) { // 從鏡頭往這個方向看會不會被地球（月球）擋住
        const b = p.dot(constDir), cc = p.lengthSq() - occluder * occluder;
        ok = !(cc > 0 && b < 0 && b * b > cc);
      }
    }
    if (ok) {
      constNdc.copy(p).add(constDir).project(cam);
      const x = (constNdc.x + 1) / 2 * w, y = (1 - constNdc.y) / 2 * h;
      ok = x > -50 && x < w + 50 && y > -20 && y < h + 20;
      if (ok) el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
    if (el.hidden === ok) el.hidden = !ok;
    if (!ok && el === constHover) { constHover = null; constTip.hidden = true; }
  });
}

// 流星：地球「仰望」時隨機劃過天空（meteors.js），流星雨期間從輻射點放射出來。
// 月球沒有大氣，月球視角改成月面撞擊閃光（ImpactFlashes，流星體直接撞上月面）。
// 在地球太空俯瞰按「流星」會自動切到仰望。預設關，記在 localStorage，網址 ?meteors=1
const METEORS_KEY = 'meteors-enabled';
let skyGlow = 0; // updateSkyLight() 算的天空亮度（0 夜、1 白天）
const meteors = new Meteors(stars);
let meteorsOn = false;
let lunarFlashes = null; // 第一次在月球視角開流星才建（lunar 是 setLunar 才建）
function setMeteorsOn(on, fromClick = false) {
  meteorsOn = on;
  meteors.setEnabled(on);
  $('meteors-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(METEORS_KEY, on);
  if (on && fromClick && !otherView() && view === 'space') setView('sky');
}
$('meteors-toggle').addEventListener('click', () => setMeteorsOn(!meteorsOn, true));
// 滑鼠移到按鈕上時說明目前有哪個流星雨
$('meteors-toggle').addEventListener('pointerenter', () => {
  const top = activeShowers(clockMs())[0];
  const when = top && (top.days < 0 ? L(`還有 ${Math.ceil(-top.days)} 天`, `in ${Math.ceil(-top.days)} days`) : top.days < 1 ? L('正是極大', 'at peak now') : L(`已過 ${Math.floor(top.days)} 天`, `${Math.floor(top.days)} days ago`));
  const now = top && top.act > 0.1
    ? L(`現在：${top.shower.name}（${top.shower.month}/${top.shower.day} 極大，${when}，母體 ${top.shower.parent}）`,
      `Now: ${top.shower.nameEn} (peak ${top.shower.month}/${top.shower.day}, ${when}; parent ${top.shower.parentEn})`)
    : L('現在沒有主要流星雨，只有零星的偶發流星', 'No major shower now, only sporadic meteors');
  $('meteors-toggle').title = L('從台灣仰望看流星（在太空俯瞰按會自動切到仰望；白天幾乎看不到）。月球沒有大氣，月球視角看的是流星體撞上月面的閃光（暗面比較明顯）。數量比真實多。',
    'Meteors seen from Taiwan (switches to the sky view; hardly visible by day). The Moon has no air, so the Moon view shows impact flashes on its surface (easier on the dark side). More than in reality.') + `\n${now}`;
});

// 地磁、極光（geomag.js）。地磁：太空俯瞰的磁力線、范艾倫輻射帶、地磁南北極（在仰望按會切回太空俯瞰）。
// 極光：太空俯瞰的南北極光橢圓、台灣仰望時北方的模擬極光（彩色光簾）；大小和亮度依 NOAA SWPC 的即時 Kp 指數（/api/kp，每 10 分鐘更新）。
// 都預設關，記在 localStorage，網址 ?geomag=1、?aurora=1
const GEOMAG_KEY = 'geomag-enabled', AURORA_KEY = 'aurora-enabled';
const magAxes = dipoleAxes(geoToVec);
const geomag = new Geomag(magAxes);
const aurora = new Aurora(magAxes);
scene.add(geomag.group, aurora.group, aurora.skyGroup);
let geomagOn = false, auroraOn = false;
let kpInfo = null;      // { kp, time, max }（NOAA SWPC）
let kpFetchedAt = 0;
const KP_DEFAULT = 3;   // 抓不到 Kp 時用的值
const KP_REFRESH_MS = 10 * 60e3;
const TAIWAN_AURORA_KP = 8; // 台灣（磁緯約 14°）大概要 Kp 8–9 的超級磁暴才看得到北方低空的紅色極光
function auroraKp() { return kpInfo?.kp ?? KP_DEFAULT; }
// 台灣仰望的極光強度：Kp 夠大時是真的；不夠時顯示「模擬 2024 年 5 月超級磁暴」的樣子（提示列會註明）
function auroraSkyStrength() {
  const kp = auroraKp();
  return kp >= TAIWAN_AURORA_KP ? Math.min(2.4, 1.0 + (kp - TAIWAN_AURORA_KP) * 0.7) : 1.3;
}
async function loadKp() {
  if (Date.now() - kpFetchedAt < KP_REFRESH_MS) return;
  kpFetchedAt = Date.now();
  try { kpInfo = await api('/api/kp'); } catch (err) { console.warn('Kp 指數載入失敗', err); }
  updateHint();
}
function setGeomagOn(on, fromClick = false) {
  geomagOn = on;
  $('geomag-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(GEOMAG_KEY, on);
  if (on && fromClick && !otherView() && view === 'sky') setView('space');
  updateHint();
}
$('geomag-toggle').addEventListener('click', () => setGeomagOn(!geomagOn, true));
function setAuroraOn(on) {
  auroraOn = on;
  $('aurora-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(AURORA_KEY, on);
  if (on) loadKp();
  updateHint();
}
$('aurora-toggle').addEventListener('click', () => setAuroraOn(!auroraOn));
setInterval(() => { if (auroraOn) loadKp(); }, 60e3);
// 地磁南北極的名稱（太空俯瞰）
const magPoleEls = [
  { dir: magAxes.P, text: L(`地磁北極（北緯 ${DIPOLE_NORTH.lat}°、西經 ${-DIPOLE_NORTH.lng}°）`, `Geomagnetic north pole (${DIPOLE_NORTH.lat}°N, ${-DIPOLE_NORTH.lng}°W)`) },
  { dir: magAxes.P.clone().negate(), text: L(`地磁南極（南緯 ${DIPOLE_NORTH.lat}°、東經 ${180 + DIPOLE_NORTH.lng}°）`, `Geomagnetic south pole (${DIPOLE_NORTH.lat}°S, ${180 + DIPOLE_NORTH.lng}°E)`) },
].map((p) => {
  const el = document.createElement('span');
  el.className = 'mag-pole';
  el.textContent = `🧲 ${p.text}`;
  el.hidden = true;
  document.body.append(el);
  return { ...p, el, pos: p.dir.clone().multiplyScalar(1.02) };
});
const mpNdc = new THREE.Vector3();
function placeMagPoles() {
  for (const p of magPoleEls) {
    let ok = geomagOn && view === 'space' && !otherView() && !hiddenByEarth(p.pos);
    if (ok) {
      mpNdc.copy(p.pos).project(camera);
      const x = (mpNdc.x + 1) / 2 * canvas.clientWidth, y = (1 - mpNdc.y) / 2 * canvas.clientHeight;
      ok = mpNdc.z < 1 && x > -100 && x < canvas.clientWidth + 100 && y > -20 && y < canvas.clientHeight + 20;
      if (ok) p.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    if (p.el.hidden === ok) p.el.hidden = !ok;
  }
}
// 地球仰望的觀測點（「從」選單）：台灣（伺服器設定的觀測點）或幾個看極光的地方。
// 換地點時 observer、up／east／north、地平格線、衛星仰角、過境預報都跟著換（太空俯瞰的台灣圖塊、海岸線不變）。
// 選極光觀測地會自動打開「極光」。不記在 localStorage；網址 ?site=tromso
const EARTH_SITES = {
  tromso: { name: L('特羅姆瑟', 'Tromsø'), full: L('挪威 特羅姆瑟', 'Tromsø, Norway'), lat: 69.649, lng: 18.956, alt: 10 },
  fairbanks: { name: L('費爾班克斯', 'Fairbanks'), full: L('美國阿拉斯加 費爾班克斯', 'Fairbanks, Alaska'), lat: 64.838, lng: -147.716, alt: 136 },
  yellowknife: { name: L('黃刀鎮', 'Yellowknife'), full: L('加拿大 黃刀鎮', 'Yellowknife, Canada'), lat: 62.454, lng: -114.372, alt: 206 },
  reykjavik: { name: L('雷克雅維克', 'Reykjavík'), full: L('冰島 雷克雅維克', 'Reykjavík, Iceland'), lat: 64.147, lng: -21.942, alt: 20 },
  hobart: { name: L('荷巴特', 'Hobart'), full: L('澳洲塔斯馬尼亞 荷巴特', 'Hobart, Tasmania'), lat: -42.882, lng: 147.327, alt: 20 },
};
let homeObserver = null; // 伺服器設定的觀測點（台灣）
let siteKey = 'taiwan';
function setSite(key) {
  const site = EARTH_SITES[key];
  const s = site ?? homeObserver;
  if (!s) return;
  siteKey = site ? key : 'taiwan';
  observer = { name: s.name, lat: s.lat, lng: s.lng, alt: s.alt ?? 0 };
  observerGd = { latitude: observer.lat * DEG, longitude: observer.lng * DEG, height: (observer.alt || 0) / 1000 };
  for (const c of [...skyGrid.children]) { skyGrid.remove(c); c.geometry.dispose(); c.material.dispose(); }
  altAzLines.length = 0;
  buildObserver();
  if (taiwanLabel) taiwanLabel.textContent = observer.name;
  markPassesDirty();
  savedSpacePos = null;
  // 看極光的地方：視線轉向極區那邊（北半球朝北、南半球朝南）、仰角 30°，視野放寬
  if (site) { lookAz = site.lat >= 0 ? 0 : 180; lookEl = 30; }
  if (view === 'sky' && !otherView()) {
    camera.up.copy(up);
    camera.position.copy(up).multiplyScalar(1.0015);
    if (site) { camera.fov = 90; camera.updateProjectionMatrix(); }
    aimSky();
  }
  updateHint();
}
// 這個地點現在看不看得到極光（提示列用）
function siteAuroraText(kpTxt) {
  const site = EARTH_SITES[siteKey];
  const ml = magLatitude(site.lat, site.lng), aml = Math.abs(ml);
  const kp = auroraKp();
  const oval = ovalMidnightLat(kp);
  const toward = ml >= 0 ? L('南', 'south') : L('北', 'north');   // 橢圓在觀測點的赤道側
  const away = ml >= 0 ? L('北', 'north') : L('南', 'south');
  const kpOverhead = Math.max(0, (OVAL_LAT0 - 4 - aml) / OVAL_PER_KP);
  let where;
  if (aml - oval > 3.5) where = L(`極光橢圓午夜時在磁緯 ${oval.toFixed(0)}°，在你的${toward}方天空`, `the oval is at magnetic latitude ${oval.toFixed(0)}° at midnight, in your ${toward}ern sky`);
  else if (aml - oval >= -1.5) where = L('午夜前後極光就在頭頂附近', 'around midnight the aurora is near the zenith');
  else if (oval - aml > 9) {
    // 離橢圓太遠，地平線上也看不到；算要多大的 Kp 才會出現在地平線附近
    const kpSee = (OVAL_LAT0 - 4 - 8 - aml) / OVAL_PER_KP;
    where = isEn ? `not visible now (the oval is at magnetic latitude ${oval.toFixed(0)}° at midnight, too far); ${kpSee <= 9 ? `a Kp ≥ ${Math.ceil(kpSee)} storm brings it low in the ${away}` : 'needs a superstorm beyond Kp 9'}`
      : `現在看不到（極光橢圓午夜時在磁緯 ${oval.toFixed(0)}°，太遠了）；${kpSee <= 9 ? `Kp ≥ ${Math.ceil(kpSee)} 的磁暴時${away}方低空才看得到` : '要超過 Kp 9 的超級磁暴'}`;
  } else where = isEn ? `aurora low in the ${away}; ${kpOverhead <= 9 ? `Kp ≥ ${Math.ceil(kpOverhead)} brings it overhead` : 'even Kp 9 cannot bring it overhead'}`
    : `極光在${away}方低空，${kpOverhead <= 9 ? `要 Kp ≥ ${Math.ceil(kpOverhead)} 才會到頭頂` : '就算 Kp 9 也到不了頭頂'}`;
  const dark = skyGlow > 0.6 ? L('；現在天太亮，入夜後才看得到', '; the sky is too bright now, wait for dark') : '';
  return isEn ? `Aurora: ${kpTxt}, ${site.full} (magnetic latitude ${ml >= 0 ? '' : '−'}${aml.toFixed(1)}°): ${where}${dark}${ml < 0 ? ' (southern lights in the southern hemisphere)' : ''}`
    : `極光：${kpTxt}，${site.full}（磁緯 ${ml >= 0 ? '' : '−'}${aml.toFixed(1)}°）${where}${dark}${ml < 0 ? '（南半球看的是南極光）' : ''}`;
}
function auroraHintText() {
  const parts = [];
  if (geomagOn && view === 'space' && !otherView()) parts.push(L('地磁：傾斜偶極（IGRF 2025 近似），向陽面壓扁、背陽面磁尾（示意）・范艾倫帶：橘＝內帶質子、藍紫＝外帶電子', 'Geomagnetism: tilted dipole (IGRF 2025 approx.), compressed on the day side, magnetotail on the night side (sketch) · Van Allen belts: orange = inner-belt protons, violet = outer-belt electrons'));
  if (auroraOn && !otherView()) {
    const kp = auroraKp();
    const kpTxt = kpInfo ? L(`Kp ${kp.toFixed(1)}（NOAA 即時，6 小時最高 ${kpInfo.max.toFixed(1)}）`, `Kp ${kp.toFixed(1)} (NOAA live, 6-hour max ${kpInfo.max.toFixed(1)})`) : L(`Kp 載入中，暫用 ${KP_DEFAULT}`, `Kp loading, using ${KP_DEFAULT}`);
    if (view === 'sky' && siteKey !== 'taiwan') {
      parts.push(siteAuroraText(kpTxt));
    } else if (view === 'sky') {
      parts.push(kp >= TAIWAN_AURORA_KP
        ? L(`極光：${kpTxt}，超級磁暴！台灣北方低空可能看得到紅色極光（畫面上的彩色光簾是模擬）`, `Aurora: ${kpTxt}, superstorm! Red aurora may be visible low in the north from Taiwan (the colored curtains are simulated)`)
        : L(`極光：${kpTxt}，台灣看不到；北方的彩色光簾是模擬（真的 Kp 8–9 超級磁暴時台灣大多只看得到低空紅光，2024/5/11 合歡山曾拍到）`, `Aurora: ${kpTxt}, not visible from Taiwan; the colored curtains in the north are simulated (in a real Kp 8–9 superstorm Taiwan mostly sees a low red glow, photographed from Hehuanshan on 2024/5/11)`));
    } else {
      parts.push(L(`極光：${kpTxt}，Kp 越大越往低緯、越亮；只有夜側看得到`, `Aurora: ${kpTxt}; higher Kp means lower latitudes and brighter; night side only`));
    }
  }
  return parts.join('・');
}

// 烏雲閃電（storm.js）：地球仰望時的雲層、地平線霧氣、閃電和雷電。在太空俯瞰按會自動切到仰望。
// 預設關，記在 localStorage，網址 ?storm=1
const STORM_KEY = 'storm-enabled';
let skySunEl = -90; // updateSkyLight() 算的太陽仰角
const storm = new Storm();
scene.add(storm.group);
// 雷聲、雨聲（storm-audio.js）：瀏覽器要使用者點過頁面才能出聲，所以按開關或第一次點擊時 unlock()。網址 ?thunder=0 不出聲
const stormAudio = new StormAudio();
stormAudio.muted = new URLSearchParams(location.search).get('thunder') === '0';
storm.onThunder = (km, kind, delay, pan) => stormAudio.thunder(km, kind, delay, pan);
function unlockStormAudio() {
  if (!stormOn) return;
  stormAudio.unlock();
  removeEventListener('pointerdown', unlockStormAudio, true);
  removeEventListener('keydown', unlockStormAudio, true);
}
let stormOn = false;
function setStormOn(on, fromClick = false) {
  stormOn = on;
  $('storm-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(STORM_KEY, on);
  if (on && fromClick && !otherView() && view === 'space') setView('sky');
  if (on && fromClick) stormAudio.unlock();
  else if (on) { addEventListener('pointerdown', unlockStormAudio, true); addEventListener('keydown', unlockStormAudio, true); }
}
$('storm-toggle').addEventListener('click', () => setStormOn(!stormOn, true));

// 白雲、霧氣、彩虹（sky-fx.js）：地球仰望的天氣效果，各自一個開關，記在 localStorage，網址 ?skyclouds=1、?fog=1、?rainbow=1。
// 在太空俯瞰按會自動切到仰望。彩虹畫在反日點周圍 42° 的真實位置；打開時視線轉過去
const skyFx = new SkyFx();
scene.add(skyFx.group);
const flyClouds = new FlyClouds(); // 飛回家途中穿過雲層
scene.add(flyClouds.mesh);
const SKY_FX = {
  clouds: { btn: 'skyclouds-toggle', key: 'skyclouds-enabled', param: 'skyclouds' },
  fog: { btn: 'fog-toggle', key: 'fog-enabled', param: 'fog' },
  rainbow: { btn: 'rainbow-toggle', key: 'rainbow-enabled', param: 'rainbow' },
};
function setSkyFx(kind, on, fromClick = false) {
  skyFx.on[kind] = on;
  $(SKY_FX[kind].btn).setAttribute('aria-pressed', String(on));
  saveToggle(SKY_FX[kind].key, on);
  if (on && fromClick && !otherView() && view === 'space') setView('sky');
  if (on && fromClick && kind === 'rainbow' && view === 'sky' && !otherView()) lookAtRainbow();
  updateHint();
}
for (const kind of Object.keys(SKY_FX)) $(SKY_FX[kind].btn).addEventListener('click', () => setSkyFx(kind, !skyFx.on[kind], true));
// 反日點的方位，和太陽仰角（度）；彩虹頂端的仰角 = 42° − 太陽仰角
function antisolar() {
  const s = earthUniforms.sunDir.value;
  const el = Math.asin(THREE.MathUtils.clamp(s.dot(up), -1, 1)) / DEG;
  const az = (Math.atan2(-s.dot(east), -s.dot(north)) / DEG + 360) % 360;
  return { az, sunEl: el };
}
function lookAtRainbow() {
  const { az, sunEl } = antisolar();
  if (SkyFx.rainbowVisible(sunEl)) turnTo(az, Math.max(8, (42 - sunEl) * 0.5));
}
// 彩虹看不到時的原因（提示列、音控提示用）
function rainbowNote() {
  if (!skyFx.on.rainbow) return null;
  const { az, sunEl } = antisolar();
  if (SkyFx.rainbowVisible(sunEl)) return L(`彩虹在太陽正對面的${dirName(az)}方（以反日點為中心、半徑 42°；太陽仰角 ${sunEl.toFixed(0)}°，彩虹頂端仰角約 ${(42 - sunEl).toFixed(0)}°）`,
    `Rainbow opposite the Sun, to the ${dirName(az)} (42° around the antisolar point; Sun at ${sunEl.toFixed(0)}°, top of the bow at about ${(42 - sunEl).toFixed(0)}°)`);
  return sunEl <= 0
    ? L('彩虹：現在太陽在地平線下，沒有陽光就沒有彩虹（加速模擬到早上或傍晚再看）', 'Rainbow: the Sun is below the horizon, no sunlight, no rainbow (simulate to morning or evening)')
    : L(`彩虹：現在太陽仰角 ${sunEl.toFixed(0)}°，彩虹在地平線下看不到（太陽低於 42° 才看得到：早上或傍晚）`, `Rainbow: the Sun is at ${sunEl.toFixed(0)}°, so the bow is below the horizon (needs the Sun below 42°: morning or evening)`);
}

// 彗星：哈雷、恩克、海爾－波普（comets.js，近似軌道根數），太陽系畫面有軌道線，地球畫面畫在星空上的真實方向。
// 彗尾背向太陽、長度依離太陽的距離（示意，有放大）。預設關，記在 localStorage，網址 ?comets=1
const COMETS_KEY = 'comets-enabled';
let cometsOn = false;
const earthPlanet = PLANETS.find((p) => p.id === 'earth');
const earthComets = COMETS.map((c) => {
  const vis = new CometVisual();
  vis.group.visible = false;
  stars.add(vis.group);
  return { c, vis, head: new THREE.Vector3() };
});
function setCometsOn(on) {
  cometsOn = on;
  if (solar) solar.showComets = on;
  for (const it of earthComets) {
    it.vis.group.visible = on;
    if (it.lunarVis) it.lunarVis.group.visible = on;
  }
  $('comets-toggle').setAttribute('aria-pressed', String(on));
  saveToggle(COMETS_KEY, on);
}
$('comets-toggle').addEventListener('click', () => setCometsOn(!cometsOn));
// 黃道（AU）→ 星空 Group 的赤道座標單位向量（+X 春分點、+Y 北極、−Z 赤經 90°）
const OBL = 23.4393 * DEG;
function eclToStars(x, y, z, out) {
  const ye = y * Math.cos(OBL) - z * Math.sin(OBL), ze = y * Math.sin(OBL) + z * Math.cos(OBL);
  return out.set(x, ze, -ye).normalize();
}
const cmA = new THREE.Vector3(), cmB = new THREE.Vector3(), cmC = new THREE.Vector3();
const MAX_TAIL_DEG = 50;
// lunarView：月球視角（從月球看和從地球看，彗星方向只差不到 0.01°，所以共用地心方向；畫在月球畫面自己的星空 Group 裡）
function updateComets(ms, lunarView = false) {
  if (!cometsOn) return;
  const E = planetPosition(earthPlanet, ms);
  for (const it of earthComets) {
    const p = cometPosition(it.c, ms), q = cometPosition(it.c, ms - 864e5);
    const r = Math.hypot(p.x, p.y, p.z);
    const delta = Math.hypot(p.x - E.x, p.y - E.y, p.z - E.z);
    const act = cometActivity(r), L = tailLengthAu(act);
    const ux = p.x / r, uy = p.y / r, uz = p.z / r;
    const bl = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) || 1;
    const bx = (q.x - p.x) / bl, by = (q.y - p.y) / bl, bz = (q.z - p.z) / bl;
    const kx = ux * 0.75 + bx * 0.35, ky = uy * 0.75 + by * 0.35, kz = uz * 0.75 + bz * 0.35;
    // 從地球看的方向（地心）；從球心看，兩點間的直線就是天球上的大圓弧
    eclToStars(p.x - E.x, p.y - E.y, p.z - E.z, it.head);
    eclToStars(p.x + ux * L - E.x, p.y + uy * L - E.y, p.z + uz * L - E.z, cmA);
    eclToStars(p.x + kx * L - E.x, p.y + ky * L - E.y, p.z + kz * L - E.z, cmB);
    for (const v of [cmA, cmB]) { // 彗星靠近地球時尾巴會橫跨半個天空：最長 MAX_TAIL_DEG
      const ang = it.head.angleTo(v) / DEG;
      if (ang > MAX_TAIL_DEG) v.lerp(it.head, 1 - MAX_TAIL_DEG / ang).normalize();
    }
    const bright = THREE.MathUtils.clamp(1.6 / Math.sqrt(r * delta), 0.25, 1) * (lunarView ? 1 : 1 - 0.8 * skyGlow);
    if (lunarView && !it.lunarVis) {
      it.lunarVis = new CometVisual();
      lunar.stars.add(it.lunarVis.group);
    }
    // 離太陽很遠（5 AU 外）時沒有彗髮、彗尾，只剩幾公里大的彗核，真實亮度 20 幾等，連大望遠鏡都很難拍到。
    // 畫成一顆暗暗的小點標出位置（不然只看到名字），名稱後面註明太遠看不到
    it.r = r;
    it.far = act < 0.05;
    (lunarView ? it.lunarVis : it.vis).update({
      head: cmC.copy(it.head).multiplyScalar(0.96), ionEnd: cmA.multiplyScalar(0.96), dustEnd: cmB.multiplyScalar(0.96),
      act, bright: it.far ? 0.75 * (lunarView ? 1 : 1 - 0.8 * skyGlow) : bright, headPx: it.far ? 24 : 8 + 10 * act,
    });
  }
}

// 星空上的名稱：彗星（地球畫面、月球視角）、正在活動的流星雨輻射點（地球仰望）；太陽系的彗星名稱由 solar-system.js 畫
const marksLayer = document.createElement('div');
marksLayer.id = 'sky-marks';
constLayer.after(marksLayer);
const markEls = new Map();
function markEl(key, text, cls, title) {
  let el = markEls.get(key);
  if (!el) {
    el = document.createElement('span');
    el.className = `const-label sky-mark ${cls}`;
    el.textContent = text;
    marksLayer.append(el);
    markEls.set(key, el);
  }
  if (el.textContent !== text) el.textContent = text;
  if (el.title !== title) el.title = title;
  return el;
}
const mkDir = new THREE.Vector3(), mkFwd = new THREE.Vector3(), mkNdc = new THREE.Vector3();
function placeMark(el, localDir) {
  let ok = !solarOn() && !skyOn();
  if (ok) {
    const { group, cam, zenith, occluder } = activeSky(); // 地球畫面或月球視角
    mkDir.copy(localDir).applyQuaternion(group.quaternion);
    cam.getWorldDirection(mkFwd);
    const p = cam.position;
    ok = mkDir.dot(mkFwd) > 0.05 && (!zenith || mkDir.dot(zenith) > 0.02);
    if (ok && occluder) { const b = p.dot(mkDir), cc = p.lengthSq() - occluder * occluder; ok = !(cc > 0 && b < 0 && b * b > cc); }
    if (ok) {
      mkNdc.copy(p).add(mkDir).project(cam);
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const x = (mkNdc.x + 1) / 2 * w, y = (1 - mkNdc.y) / 2 * h;
      ok = x > -50 && x < w + 50 && y > -20 && y < h + 20;
      if (ok) el.style.transform = `translate(${(x + 8).toFixed(1)}px, ${(y - 16).toFixed(1)}px)`;
    }
  }
  if (el.hidden === ok) el.hidden = !ok;
}
const radiantDir = new THREE.Vector3();
function renderSkyMarks() {
  const seen = new Set();
  if (cometsOn) {
    for (const it of earthComets) {
      const far = it.far ? L(`（離太陽 ${Math.round(it.r)} AU，太暗看不到）`, ` (${Math.round(it.r)} AU from the Sun, too faint to see)`) : '';
      const farTip = it.far ? L(`
現在離太陽 ${it.r.toFixed(1)} AU，沒有彗髮和彗尾，只剩幾公里大的彗核，亮度 20 幾等，肉眼和一般望遠鏡都看不到；畫面上的暗點只是標出位置。`,
        `
Now ${it.r.toFixed(1)} AU from the Sun: no coma or tail, just a nucleus a few km across, around magnitude 20+, invisible to the eye and ordinary telescopes; the faint dot only marks its position.`) : '';
      placeMark(markEl(it.c.id, `☄ ${L(it.c.name, it.c.nameEn)}${far}`, 'comet', `${it.c.en}: ${L(it.c.text, it.c.textEn)}${farTip}`), it.head);
      seen.add(it.c.id);
    }
  }
  if (meteorsOn && view === 'sky' && !otherView()) {
    for (const a of activeShowers(clockMs())) {
      if (a.act < 0.15) continue;
      const s = a.shower, key = `shower-${s.name}`;
      const el = isEn ? markEl(key, `✦ ${s.nameEn} radiant`, 'shower', `${s.nameEn}: peak ${s.month}/${s.day}, ZHR about ${s.zhr}, parent ${s.parentEn}. Meteors radiate outward from here`)
        : markEl(key, `✦ ${s.name}輻射點`, 'shower', `${s.name}：${s.month}/${s.day} 極大，ZHR 約 ${s.zhr}，母體 ${s.parent}。流星從這裡往四周放射`);
      placeMark(el, raDecDir(s.ra, s.dec, radiantDir));
      seen.add(key);
    }
  }
  for (const [k, el] of markEls) if (!seen.has(k) && !el.hidden) el.hidden = true;
}

// 左上角「⚙ 設定」：收起／展開工具列的所有設定按鈕（預設收起，記在 localStorage）
const TOOLBAR_KEY = 'toolbar-open';
function setToolbarOpen(open) {
  $('bar').classList.toggle('collapsed', !open);
  $('settings-toggle').setAttribute('aria-expanded', String(open));
  try { localStorage.setItem(TOOLBAR_KEY, open ? '1' : '0'); } catch { /* optional */ }
}
$('settings-toggle').addEventListener('click', () => setToolbarOpen($('bar').classList.contains('collapsed')));
try { if (localStorage.getItem(TOOLBAR_KEY) === '1') setToolbarOpen(true); } catch { /* optional */ }

// 側欄可以捲動，資料浮出框（.pop）是 position: fixed：位置跟著那一列，列捲出側欄時不顯示
const popRows = [...document.querySelectorAll('#bar-tools .starlink')];
function placePops() {
  const box = $('bar-tools').getBoundingClientRect();
  for (const row of popRows) {
    const r = row.getBoundingClientRect(), y = (r.top + r.bottom) / 2;
    row.style.setProperty('--pop-y', `${y}px`);
    row.classList.toggle('scrolled-out', y < box.top || y > box.bottom);
  }
}
for (const type of ['mouseover', 'focusin', 'scroll']) $('bar-tools').addEventListener(type, placePops, { passive: true });
addEventListener('resize', placePops);

// 背景音樂：YouTube 嵌入播放器，按「♪ 音樂」才載入、自動循環播放（瀏覽器不允許沒按過就自動播有聲音的影片，所以不記開關）。
// 播放器放在畫面最下面的小條（#music-box），預設收起只剩標題列，按 ▴ 展開影片；關掉就移除 iframe。
// 各畫面的背景音樂：按「太陽系」播〈Hie to Kolob〉、按「月球」播〈月光奏鳴曲〉、按「地球」播〈舒曼共振 地球的心跳〉，離開那個畫面就關掉（自己按「♪ 音樂」開的不關）
const TRACKS = {
  kolob: { id: '7OdUBvB3Ots', title: 'If You Could Hie to Kolob — Lex de Azevedo' },
  moonlight: { id: '2nnahp87DGU', title: '月光奏鳴曲 Moonlight Sonata — Beethoven' },
  earth: { id: 'yPJ2jyVg3Pc', title: '舒曼共振 7.83Hz 地球的心跳 — DreamCloud music' },
};
const SCENE_TRACK = { solar: 'kolob', lunar: 'moonlight', earth: 'earth' };
let musicFrom = null; // 音樂是進哪個畫面自動開的（'solar'／'lunar'／'earth'），離開那個畫面時關掉
let musicTrack = null;
function setMusic(on, track = 'kolob') {
  if (!on) musicFrom = null;
  $('music-toggle').setAttribute('aria-pressed', String(on));
  $('music-box').hidden = !on;
  const box = $('music-frame');
  box.replaceChildren();
  musicTrack = on ? track : null;
  if (!on) return;
  const { id, title } = TRACKS[track];
  $('music-title').textContent = `♪ ${title}`;
  const f = document.createElement('iframe');
  // enablejsapi：開頁面自動播被瀏覽器擋時，第一次點擊再用 postMessage 叫它播（kickMusic）
  f.src = `https://www.youtube.com/embed/${id}?autoplay=1&loop=1&playlist=${id}&rel=0&enablejsapi=1`;
  f.allow = 'autoplay; encrypted-media; picture-in-picture';
  f.referrerPolicy = 'strict-origin-when-cross-origin';
  f.title = title;
  // 自動播放偶爾沒開始（播放器還沒準備好、或是語音切換時頁面還沒被點過）：載入後補送幾次 playVideo
  f.addEventListener('load', () => { for (const t of [500, 1500, 3500]) setTimeout(() => postPlay(f), t); });
  box.append(f);
  if (!navigator.userActivation?.hasBeenActive) {
    addEventListener('pointerdown', kickMusic, true);
    addEventListener('keydown', kickMusic, true);
  }
}
function postPlay(f) {
  f?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
}
// 按畫面按鈕（或音控）進入時呼叫（拉遠自動切換的不播）：換成這個畫面的音樂。
// 自己按「♪ 音樂」開的也跟著換曲（以前不換，音控切畫面時看起來像音樂沒切換），但仍然算手動開的，離開畫面不關
function sceneMusic(scene) {
  const track = SCENE_TRACK[scene];
  if (!track) return;
  const manual = !$('music-box').hidden && !musicFrom;
  if (musicTrack !== track) setMusic(true, track);
  musicFrom = manual ? null : scene;
}
// 離開畫面時呼叫：音樂是這個畫面自動開的就關掉
function leaveSceneMusic(scene) {
  if (musicFrom === scene) setMusic(false);
}
// 開頁面就在地球畫面時自動開地球的音樂。瀏覽器通常不允許使用者還沒操作就播有聲音的影片，
// 所以第一次點擊／按鍵時再對播放器送 playVideo（已經在播的話沒影響，也不會從頭開始）
function kickMusic() {
  removeEventListener('pointerdown', kickMusic, true);
  removeEventListener('keydown', kickMusic, true);
  postPlay($('music-frame').querySelector('iframe'));
}
function startupMusic() {
  if (otherView() || new URLSearchParams(location.search).get('music') === '0') return;
  sceneMusic('earth');
  addEventListener('pointerdown', kickMusic, true);
  addEventListener('keydown', kickMusic, true);
}
$('music-toggle').addEventListener('click', () => setMusic($('music-box').hidden, SCENE_TRACK[lunarOn() ? 'lunar' : solarOn() ? 'solar' : 'earth']));
$('music-close').addEventListener('click', () => setMusic(false));
// ▴／▾：展開／收起影片（收起時音樂照樣播放）
$('music-min').addEventListener('click', () => {
  const min = $('music-box').classList.toggle('min');
  $('music-min').textContent = min ? '▴' : '▾';
  $('music-min').title = $('music-min').ariaLabel = min ? L('展開影片', 'Show video') : L('收起影片', 'Hide video');
});

// 衛星清單面板旁的「> / <」：收起／打開右邊面板（預設打開，記在 localStorage）
const PANEL_KEY = 'panel-open';
function setPanelOpen(open) {
  document.body.classList.toggle('panel-closed', !open);
  const btn = $('panel-toggle');
  btn.textContent = open ? '>' : '<';
  btn.title = open ? L('收起衛星清單', 'Collapse the satellite list') : L('打開衛星清單', 'Open the satellite list');
  btn.setAttribute('aria-expanded', String(open));
  if (!open) hideSatTip();
  try { localStorage.setItem(PANEL_KEY, open ? '1' : '0'); } catch { /* optional */ }
}
$('panel-toggle').addEventListener('click', () => setPanelOpen(document.body.classList.contains('panel-closed')));
try { if (localStorage.getItem(PANEL_KEY) === '0') setPanelOpen(false); } catch { /* optional */ }

// 地球自轉：場景本來是「地球固定」（台灣永遠在同一個位置，衛星軌跡每圈往西偏）。
// 開啟後改成太空固定的視角：每幀依 GMST（地球轉了多少）的變化，把鏡頭和星空反向轉同樣角度，
// 畫面上就變成地球在自轉、軌道平面和星空不動。軌道線、尾巴改用慣性座標畫（見 updatePath、updateTail）。
// 只轉太空俯瞰的鏡頭；台灣仰望本來就是站在地面上看。
const SPIN_KEY = 'spin-enabled';
const Y_AXIS = new THREE.Vector3(0, 1, 0);
// 一幀內時間跳超過這麼多（跳到過境、回放拖時間軸）就不轉鏡頭，免得台灣被轉走。
// 高倍速時正常一幀就會走好幾分鐘，所以門檻跟著倍速放大（約 1 秒真實時間）
const SPIN_JUMP_MS = 10 * 60e3;
const spinJumpMs = () => Math.max(SPIN_JUMP_MS, (sim ? sim.speed : 1) * 1000);
let spinLast = null; // { ms, gmst }
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// 即時模式下地球每小時只轉 15°，看不出來：開自轉時如果還在即時，就自動開 SPIN_SIM_SPEED 倍加速模擬；
// 關掉自轉時，如果加速模擬是自轉幫忙開的（而且還是那個倍速），就回到即時。回放中不動時鐘。
const SPIN_SIM_SPEED = 200;
let spinStartedSim = false;
let spinPrevSpeed = null; // 自動開加速前滑桿的倍速，回到即時時還原
function setSpin(on) {
  spin = on;
  spinLast = null;
  for (const s of sats.values()) s.pathAt = -Infinity;
  $('spin-toggle').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem(SPIN_KEY, on ? '1' : '0'); } catch { /* optional */ }
  if (lunar) lunar.spin = on;
  // 月球視角：月球 27.3 天才轉一圈，倍速低時看不出來，打開時一律拉到 LUNAR_SPIN_SPEED 倍；
  // 關掉時還是那個倍速就回到打開前的倍速
  if (lunarOn()) {
    if (on) raiseLunarSpinSpeed();
    else if (sim && !replay && sim.speed === LUNAR_SPIN_SPEED) {
      const back = lunarSpinPrev ?? LUNAR_SIM_SPEED;
      simSpeed.value = sliderFor(back);
      setSim(back);
    }
    spinStartedSim = false;
    tickSlow();
    return;
  }
  if (on && !sim && !replay) {
    spinPrevSpeed = simSpeed.value;
    simSpeed.value = sliderFor(SPIN_SIM_SPEED);
    setSim(SPIN_SIM_SPEED);
    spinStartedSim = true;
    return; // setSim 已經呼叫 tickSlow
  }
  if (!on && spinStartedSim && sim && !replay && sim.speed === SPIN_SIM_SPEED) {
    if (spinPrevSpeed !== null) simSpeed.value = spinPrevSpeed;
    setSim(null);
  }
  spinStartedSim = false;
  tickSlow();
}
// frame() 每幀、在 controls.update() 之前呼叫
function applySpin(ms) {
  if (!spin) return;
  const gmst = sgp4.gstime(new Date(ms));
  if (spinLast && Math.abs(ms - spinLast.ms) < spinJumpMs()) {
    const d = wrapPi(gmst - spinLast.gmst);
    // 地球往東轉 d → 太空固定的東西在「地球座標」裡往西轉 d（繞 +Y 轉負角度 = 經度減少）
    if (view === 'space') camera.position.applyAxisAngle(Y_AXIS, -d);
  }
  spinLast = { ms, gmst };
  for (const s of sats.values()) {
    if (s.pathGmst != null) s.path.rotation.y = -wrapPi(gmst - s.pathGmst);
  }
}
$('spin-toggle').addEventListener('click', () => setSpin(!spin));

// 太陽、月亮（sun-moon.js）：一直顯示（沒有開關）。設定列顯示從台灣看的仰角、方位（月亮再加月相）。
const sunMoon = new SunMoon(scene, TEX);
sunMoon.sunOn = sunMoon.moonOn = true;
const sunLabel = makeLabel('place', L('太陽 Sun', 'Sun'));
const moonLabel = makeLabel('place', L('月亮 Moon', 'Moon'));
// 從台灣看的仰角、方位（world：場景座標）
const topoDir = new THREE.Vector3();
function lookFromTaiwan(world) {
  topoDir.copy(world).sub(up).normalize();
  const el = Math.asin(THREE.MathUtils.clamp(topoDir.dot(up), -1, 1)) / DEG;
  const az = (Math.atan2(topoDir.dot(east), topoDir.dot(north)) / DEG + 360) % 360;
  return { el, az };
}
const fmtLook = ({ el, az }) => `${L('仰角', 'El')} ${el >= 0 ? '+' : '−'}${Math.abs(el).toFixed(1)}° · ${L('方位', 'Az')} ${az.toFixed(0)}° ${compassName(az)}`;
// tickSlow 每 250 毫秒呼叫（數字不用每幀更新）
function renderSunMoonInfo() {
  if (sunMoon.sunOn) {
    const text = fmtLook(lookFromTaiwan(sunMoon.sunPos));
    if ($('sun-info').textContent !== text) $('sun-info').textContent = text;
  }
  if (sunMoon.moonOn && sunMoon.moonInfo) {
    const { illum, elong } = sunMoon.moonInfo;
    const text = `${fmtLook(lookFromTaiwan(sunMoon.moonPos))} · ${isEn ? phaseNameEn(elong) : phaseName(elong)} ${Math.round(illum * 100)}%`;
    if ($('moon-info').textContent !== text) $('moon-info').textContent = text;
  }
}
// updateLabels 每幀呼叫：太空俯瞰時被地球擋住、台灣仰望時在地平線下就不顯示
function placeSunMoonLabels() {
  const shown = (on, world) => on && (view === 'space' ? !hiddenByEarth(world) : lookFromTaiwan(world).el > 0);
  const sunShown = sunMoon.sunOn && (view === 'space' ? !hiddenByEarth(sunMoon.sunDrawPos) : lookFromTaiwan(sunMoon.sunPos).el > 0);
  placeLabel(sunLabel, sunMoon.sunDrawPos, sunShown);
  placeLabel(moonLabel, sunMoon.moonPos, shown(sunMoon.moonOn, sunMoon.moonPos));
}

// 太陽系示意模式（solar-system.js）：獨立的場景和鏡頭，地球畫面的東西全部隱藏，退出時原樣回來。
// 行星公轉很慢，所以倍速上限提高到 SOLAR_MAX_SPEED；還在即時的話自動開 SOLAR_SIM_SPEED 倍（地球約 5 分鐘一圈），
// 退出時如果倍速是這裡開的（而且沒改過）就回到原本的倍速（地球自轉開著就回 200 倍，不然回到即時），上限降回 SIM_MAX_SPEED（5 萬）。
const SOLAR_SIM_SPEED = 1e5;
let solarStartedSim = false, solarPrevSpeed = null; // 自動開加速前滑桿的倍速
function setSolar(on) {
  if (on === solarOn()) return;
  // 離開太陽系：音樂是進太陽系時自動開的就關掉（使用者自己按「♪ 音樂」開的不關）
  if (!on) leaveSceneMusic('solar'); else leaveSceneMusic('earth'); // 離開地球（含拉遠自動切換）也關掉地球的音樂
  if (on && lunarOn()) setLunar(false);
  solar ??= new SolarSystem(canvas, earthUniforms.dayMap);
  solar.showComets = cometsOn;
  solar.showOrbits = orbitsOn;
  solar.setOn(on);
  resize();
  controls.enabled = !on && view === 'space';
  document.body.classList.toggle('solar', on);
  updateSceneButtons();
  if (on) {
    setSimMax(SOLAR_MAX_SPEED);
    if (!replay && (!sim || (spin && spinStartedSim && sim.speed === SPIN_SIM_SPEED))) {
      solarPrevSpeed = speedFromSlider();
      simSpeed.value = sliderFor(SOLAR_SIM_SPEED);
      setSim(SOLAR_SIM_SPEED);
      solarStartedSim = true;
    }
  } else {
    const back = solarStartedSim && sim && !replay && (sim.speed === SOLAR_SIM_SPEED || sim.speed === SKY_SIM_SPEED);
    solarStartedSim = false;
    setSimMax(SIM_MAX_SPEED);
    if (back) {
      if (spin && spinStartedSim) { simSpeed.value = sliderFor(SPIN_SIM_SPEED); setSim(SPIN_SIM_SPEED); } else {
        if (solarPrevSpeed !== null) simSpeed.value = sliderFor(solarPrevSpeed);
        setSim(null);
      }
    }
    for (const s of sats.values()) s.pathAt = -Infinity;
    spinLast = null;
    markPassesDirty();
  }
  syncSky();
  updateHint();
  tickSlow();
}
$('solar-toggle').addEventListener('click', () => {
  const on = !solarOn();
  setSolar(on);
  if (on) { solar.resetView(); sceneMusic('solar'); } // 每次進入都從起始鏡頭（整個太陽系置中）開始
});

// 地球畫面拉遠到離地 SOLAR_AUTO_KM 以上就自動切到太陽系。切過去前先把鏡頭拉回 SOLAR_BACK_KM，
// 之後按「地球」回來時才不會馬上又切走
const SOLAR_AUTO_KM = 400000, SOLAR_BACK_KM = 350000;
function autoSolar() {
  if (camFly || otherView() || (camera.position.length() - 1) * EARTH_KM <= SOLAR_AUTO_KM) return;
  camera.position.setLength(1 + SOLAR_BACK_KM / EARTH_KM);
  setSolar(true);
}

// 月球視角（lunar.js）：獨立的場景和鏡頭，月球在中心，繞月衛星、地球、太陽在真實位置。
// LRO 等低軌道衛星約 2 小時繞一圈，所以還在即時的話自動開 LUNAR_SIM_SPEED 倍（約 2 分鐘一圈）；
// 退出時如果倍速還是這裡開的就回到即時。
// 月球視角的追蹤清單：比照地球的清單（點一下標示軌道、滑鼠停留看簡介），列出繞月衛星，依高度排序。
// 右邊的「仰角」欄改成離月面高度；看得到地球（沒被月球擋住、可以和地球通訊）時顯示綠色。
const lunarRows = new Map(); // id -> { el, name, elev, sub }
function lunarRow(id, color) {
  const el = document.createElement('li');
  el.className = 'row';
  el.tabIndex = 0;
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = color;
  const name = document.createElement('span');
  name.className = 'name';
  const elev = document.createElement('span');
  elev.className = 'elev';
  const remove = document.createElement('button');
  remove.className = 'remove';
  remove.type = 'button';
  remove.textContent = '×';
  remove.setAttribute('aria-label', L('移除', 'Remove'));
  remove.addEventListener('click', (e) => { e.stopPropagation(); setLunarHidden(id, true); });
  const sub = document.createElement('span');
  sub.className = 'sub';
  el.append(dot, name, elev, remove, sub);
  const pick = () => { lunar.select(id); renderLunarList(); };
  el.addEventListener('click', pick);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
  const tip = () => lunarTip(id, el);
  el.addEventListener('mouseenter', tip);
  el.addEventListener('focus', tip);
  el.addEventListener('mouseleave', hideSatTip);
  el.addEventListener('blur', hideSatTip);
  const row = { el, name, elev, sub };
  lunarRows.set(id, row);
  return row;
}
// 移除／加回繞月衛星（記在 localStorage lunar-hidden；伺服器還是五顆都抓，只是不畫）
function loadLunarHidden() {
  try {
    const ids = JSON.parse(localStorage.getItem('lunar-hidden') || '[]');
    for (const id of ids) lunar.setHidden(String(id), true);
  } catch { /* 沒有就全部顯示 */ }
}
function setLunarHidden(id, hide) {
  lunar.setHidden(id, hide);
  try { localStorage.setItem('lunar-hidden', JSON.stringify([...lunar.hidden])); } catch { /* 不記也沒關係 */ }
  if (hide) { lunarRows.get(id)?.el.remove(); lunarRows.delete(id); hideSatTip(); }
  renderLunarList();
  updateHint();
}
function lunarTip(id, el) {
  const i = LUNAR_INFO[id];
  showInfoTip({ ...i, kind: L(i.kind, i.kindEn), text: L(i.text, i.textEn), zh: isEn ? null : i.zh,
    facts: [`NORAD ${i.norad}`, ...(isEn ? i.factsEn : i.facts), L('位置：NASA JPL Horizons', 'Positions: NASA JPL Horizons')] }, el);
}
// 「加入」選單在月球視角列出被移除的繞月衛星
function lunarMenuItems(q) {
  return Object.entries(LUNAR_INFO)
    .filter(([id, i]) => lunar.hidden.has(id)
      && (!q || String(i.norad).startsWith(q) || i.title.toLowerCase().includes(q) || i.zh?.includes(q) || i.kind.toLowerCase().includes(q)))
    .map(([id, i]) => ({ id, en: i.zh ? `${i.title} ${i.zh}` : i.title, kind: i.kind }));
}

// tickSlow 每 250 毫秒呼叫（只在月球視角）
function renderLunarList() {
  const list = lunar.listInfo(clockMs());
  list.forEach((x, i) => {
    const row = lunarRows.get(x.id) || lunarRow(x.id, x.color);
    if ($('lunar-list').children[i] !== row.el) $('lunar-list').insertBefore(row.el, $('lunar-list').children[i] || null);
    row.el.classList.toggle('selected', lunar.selected === x.id);
    if (row.name.textContent !== x.name) row.name.textContent = x.name;
    if (x.shown) {
      row.elev.textContent = `${Math.round(x.alt).toLocaleString()} km`;
      row.elev.classList.toggle('up', x.seesEarth);
      const per = x.period >= 7200 ? `${(x.period / 3600).toFixed(1)} ${L('小時', 'h')}` : `${Math.round(x.period / 60)} ${L('分鐘', 'min')}`;
      row.sub.textContent = isEn ? `Period ${per} · ${x.speed.toFixed(2)} km/s · ${x.seesEarth ? 'Earth in view' : 'behind the Moon (no contact with Earth)'}`
      : `週期 ${per} · 速度 ${x.speed.toFixed(2)} km/s · ${x.seesEarth ? '看得到地球' : '在月球背後（和地球斷訊）'}`;
    } else {
      row.elev.textContent = '';
      row.elev.classList.remove('up');
      row.sub.textContent = x.error;
    }
    row.sub.classList.toggle('err', !x.shown && x.error !== L('載入中…', 'Loading…'));
  });
  const n = list.filter((x) => x.shown).length;
  $('count').textContent = list.length
    ? L(`繞月衛星 ${n} 顆，依高度排序（綠色 = 看得到地球）`, `${n} lunar orbiters, sorted by altitude (green = Earth in view)`)
    : L('清單是空的，從下面「加入」選回繞月衛星', 'The list is empty; use "Add" below to bring orbiters back');
}

// 上方的「地球｜月球｜太陽系」切換：目前的畫面亮起來
function updateSceneButtons() {
  const cur = lunarOn() ? 'lunar' : solarOn() ? 'solar' : 'earth';
  for (const [id, key] of [['earth-view', 'earth'], ['lunar-toggle', 'lunar'], ['solar-toggle', 'solar']]) {
    $(id).classList.toggle('active', cur === key);
    $(id).setAttribute('aria-pressed', String(cur === key));
  }
  syncSky();
}

// 仰望：地球畫面是站在台灣（view === 'sky'）；月球畫面站在月球、太陽系畫面站在選的行星（SkyView）。
// 「從哪裡仰望」選單（#sky-body）選月球會切到月球畫面、選行星會切到太陽系畫面。
// 行星自轉一圈幾小時到幾天，太陽系自動開的 10 萬倍太快（星空狂轉），所以進行星或月球的仰望時，
// 如果倍速是自動開的，就改成 SKY_SIM_SPEED，離開時還原。
const SKY_SIM_SPEED = 300;
let skyPlanet = 'mars', skySpeedFrom = null;
function syncSky() {
  const want = view === 'sky' && otherView() ? (lunarOn() ? 'moon' : skyPlanet) : null;
  if (want) {
    skyView ??= new SkyView(canvas, earthUniforms.dayMap);
    skyView.setAltAz(altAzOn);
    skyView.setHorizon(horizonOn);
    skyView.resize(window.innerWidth, window.innerHeight);
    if (skyView.body !== want) skyView.setBody(want);
  }
  const on = Boolean(want);
  const changed = on !== skyOn();
  skyView?.setOn(on);
  document.body.classList.toggle('skyview', on);
  if (solar) { solar.controls.enabled = solar.on && !on; solar.labelsEl.hidden = !solar.on || on; }
  if (lunar) { lunar.controls.enabled = lunar.on && !on; lunar.labelsEl.hidden = !lunar.on || on; }
  $('sky-body').value = want ?? (lunarOn() ? 'moon' : solarOn() ? skyPlanet : siteKey === 'taiwan' ? 'earth' : `site:${siteKey}`); // 沒在仰望時顯示按「仰望」會站在哪裡
  if (changed || on) applySkySpeed(on);
  if (changed) updateHint();
}
function applySkySpeed(on) {
  if (skySpeedFrom !== null && sim?.speed !== SKY_SIM_SPEED) skySpeedFrom = null; // 使用者改過倍速
  if (on) {
    const auto = sim && ((solarStartedSim && sim.speed === SOLAR_SIM_SPEED) || (lunarStartedSim && sim.speed === LUNAR_SIM_SPEED));
    if (!replay && auto) { skySpeedFrom = sim.speed; simSpeed.value = sliderFor(SKY_SIM_SPEED); setSim(SKY_SIM_SPEED); }
  } else if (skySpeedFrom !== null) {
    const from = skySpeedFrom;
    skySpeedFrom = null;
    if (sim && !replay && otherView()) { simSpeed.value = sliderFor(from); setSim(from); }
  }
}
$('sky-body').addEventListener('change', (e) => {
  const id = e.target.value;
  if (view !== 'sky') setView('sky');
  if (id === 'earth' || id.startsWith('site:')) {
    setSolar(false); setLunar(false);
    setSite(id === 'earth' ? 'taiwan' : id.slice(5));
    if (siteKey !== 'taiwan' && !auroraOn) setAuroraOn(true);
  }
  else if (id === 'moon') setLunar(true);
  else { skyPlanet = id; setSolar(true); }
  syncSky();
});
// 按「地球」（或音控）：回到地球的太空俯瞰，鏡頭重置成台灣在中央的起始大小（離地約 1.5 萬 km）
$('earth-view').addEventListener('click', () => {
  setSolar(false); setLunar(false);
  if (view !== 'space') setView('space');
  homeSpace();
  syncSky();
  updateSceneButtons();
  sceneMusic('earth');
});

// 自轉時用最高倍速 10000 倍：月球約 3.9 分鐘轉一圈（每秒 1.5°）、地球約 8.6 秒一圈、LRO 約 0.7 秒繞一圈
// 不跟著 SIM_MAX_SPEED（5 萬倍時一段 4 天的星曆 7 秒就用完，抓一段要約 5 秒，會跟不上）
const LUNAR_SIM_SPEED = 60, LUNAR_SPIN_SPEED = 10000;
let lunarSpinPrev = null; // 自轉拉到最高倍速之前的倍速
function raiseLunarSpinSpeed() {
  if (replay || (sim && sim.speed >= LUNAR_SPIN_SPEED)) return;
  lunarSpinPrev = sim ? sim.speed : null;
  simSpeed.value = sliderFor(LUNAR_SPIN_SPEED);
  setSim(LUNAR_SPIN_SPEED);
}
let lunarStartedSim = false, lunarPrevSlider = null;
function setLunar(on) {
  if (on === lunarOn()) return;
  if (!on) leaveSceneMusic('lunar'); else leaveSceneMusic('earth');
  if (on && solarOn()) setSolar(false);
  if (!lunar) {
    lunar = new LunarView(canvas, earthUniforms.dayMap, TEX);
    lunar.showOrbits = orbitsOn;
    lunar.showSats = satsOn;
    lunar.setBoost(shadeBoost);
    // 衛星模型是金屬材質，要有環境反射才不會是黑的（和地球畫面共用同一張）
    lunar.scene.environment = scene.environment;
    lunar.scene.environmentIntensity = scene.environmentIntensity;
  }
  lunar.spin = spin;
  lunar.setOn(on);
  resize();
  controls.enabled = !on && view === 'space';
  document.body.classList.toggle('lunar', on);
  updateSceneButtons();
  // 追蹤清單換成繞月衛星；過境預報是地球的功能，先藏起來；「加入」改成加回被移除的繞月衛星
  $('list').hidden = $('quota').hidden = on;
  if (on && !lunar.loadedHidden) { loadLunarHidden(); lunar.loadedHidden = true; }
  addInput.value = '';
  addInput.setCustomValidity('');
  addInput.placeholder = on ? L('加入繞月衛星（名稱）', 'Add a lunar orbiter (name)') : L('NORAD 編號或名稱', 'NORAD number or name');
  addInput.setAttribute('aria-label', addInput.placeholder);
  closeAddMenu();
  $('lunar-list').hidden = !on;
  document.querySelector('[data-tab="passes"]').hidden = on;
  if (on && passTab) setTab('list');
  hideSatTip();
  if (on) renderLunarList(); else renderCount();
  if (on) {
    // 還在即時（或是地球自轉自動開的 200 倍）就改成月球用的倍速
    const auto = !sim || (spin && spinStartedSim && sim.speed === SPIN_SIM_SPEED);
    if (!replay && auto) {
      const speed = spin ? LUNAR_SPIN_SPEED : LUNAR_SIM_SPEED;
      lunarSpinPrev = LUNAR_SIM_SPEED;
      lunarPrevSlider = sim ? spinPrevSpeed : simSpeed.value; // 地球自轉自動開的倍速之前，滑桿原本的位置
      simSpeed.value = sliderFor(speed);
      setSim(speed);
      lunarStartedSim = true;
    }
    if (spin) raiseLunarSpinSpeed(); // 已經在加速模擬但倍速太低時也拉上去
  } else {
    const back = lunarStartedSim && sim && !replay && (sim.speed === LUNAR_SIM_SPEED || sim.speed === LUNAR_SPIN_SPEED || sim.speed === SKY_SIM_SPEED);
    lunarStartedSim = false;
    if (back) {
      // 回到地球畫面：自轉開著就回自轉用的 200 倍，不然回到即時
      if (spin) {
        spinPrevSpeed = lunarPrevSlider;
        simSpeed.value = sliderFor(SPIN_SIM_SPEED);
        setSim(SPIN_SIM_SPEED);
        spinStartedSim = true;
      } else {
        if (lunarPrevSlider !== null) simSpeed.value = lunarPrevSlider;
        setSim(null);
      }
    }
    for (const s of sats.values()) s.pathAt = -Infinity;
    spinLast = null;
    markPassesDirty();
  }
  syncSky();
  updateHint();
  tickSlow();
}
$('lunar-toggle').addEventListener('click', () => {
  const on = !lunarOn();
  setLunar(on);
  if (on) { lunar.resetView(); sceneMusic('lunar'); } // 每次進入都從起始鏡頭（月球置中、太陽那側）開始
});

// ---------- 回放 ----------
// 用伺服器記錄的歷史資料（雲圖每 10 分鐘一張、保留 24 小時；星鏈 TLE 每 2.5 小時一份、保留 30 天），
// 把時鐘撥回過去播放。只回放有開啟的圖層；追蹤清單的衛星用 SGP4 往回推算。
let archive = { starlink: [], clouds: [], weather: [] }; // [{ t, file }]，舊到新（weather 是每天一份）
let historyAt = 0;
async function loadHistory() {
  try {
    archive = { weather: [], ...(await api('/api/history')) };
    historyAt = Date.now();
  } catch (err) {
    console.warn('讀取歷史資料清單失敗', err);
  }
}

// 模擬到過去時，星鏈改用那時候的 TLE（t ≤ 時鐘的最後一份）；即時或比最新備份還晚就用最新資料。
let starlinkWant;
function applyHistory() {
  const ms = clockMs();
  clouds.showAt(ms, archive.clouds, Boolean(sim));
  weather.showAt(ms, archive.weather, Boolean(sim));
  if (!starlink.enabled || !starlink.worker) return;
  const list = archive.starlink;
  let want = null;
  if (sim && list.length && ms < list[list.length - 1].t) {
    want = list[0].file;
    for (const h of list) { if (h.t <= ms) want = h.file; else break; }
  }
  if (want !== starlinkWant) { starlinkWant = want; starlink.useDataset(want); }
}

let replay = null; // { speed, playing }
let replayDragging = false;
const replayPos = $('replay-pos'), replayPlay = $('replay-play'), replaySpeed = $('replay-speed');

function updateReplayButton() {
  const any = clouds.enabled || starlink.enabled || weather.enabled;
  $('replay-toggle').disabled = !any;
  $('replay-toggle').title = any ? L('用伺服器記錄的歷史資料，回放有開啟的圖層（衛星雲圖、星鏈、溫度／風）', 'Replay the open layers (clouds, Starlink, temp / wind) from history recorded by the server') : L('先開啟衛星雲圖、星鏈或溫度／風', 'Turn on satellite clouds, Starlink or temp / wind first');
}

function fmtTaipei(ms) {
  return new Date(ms).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function showReplayBar(on) {
  $('replay-bar').hidden = !on;
  document.body.classList.toggle('replaying', on);
}

const WEATHER_REPLAY_MS = 24 * 3600e3;
async function startReplay() {
  await loadHistory();
  const starts = [];
  if (clouds.enabled && archive.clouds.length) starts.push(archive.clouds[0].t);
  if (starlink.enabled && archive.starlink.length) starts.push(archive.starlink[0].t);
  // 測站資料預設永久保留，只回放最近 24 小時（和雲圖一樣）
  if (weather.enabled && archive.weather.length) starts.push(Math.max(archive.weather[0].t, Date.now() - WEATHER_REPLAY_MS));
  showReplayBar(true);
  if (!starts.length) {
    replay = null;
    replayPos.disabled = replayPlay.disabled = true;
    $('replay-time').textContent = L('還沒有歷史資料。伺服器開著時會自動累積：雲圖每 10 分鐘一張，星鏈每 2.5 小時一份，測站每 10 分鐘一筆。', 'No history yet. The server collects it while running: clouds every 10 min, Starlink every 2.5 h, stations every 10 min.');
    return;
  }
  // 從「每個有開的圖層都有歷史資料」的時刻開始：星鏈備份通常比雲圖早一天以上，
  // 用最早的會先播很久不會動、調淡的第一張雲圖。
  const start = Math.max(...starts);
  replay = { speed: Number(replaySpeed.value), playing: true };
  replayPos.disabled = replayPlay.disabled = false;
  replayPos.min = String(start);
  replayPos.max = String(Date.now());
  replayPos.step = '60000';
  setSim(replay.speed, start);
  renderReplay();
}

function exitReplay() {
  const was = Boolean(replay);
  replay = null;
  showReplayBar(false);
  if (was) setSim(null);
}

function setReplayPlaying(on) {
  if (!replay) return;
  replay.playing = on;
  setSim(on ? replay.speed : 0);
  renderReplay();
}

function renderReplay() {
  if (!replay) return;
  const ms = clockMs();
  if (!replayDragging) replayPos.value = String(ms);
  replayPlay.textContent = replay.playing ? L('⏸ 暫停', '⏸ Pause') : L('▶ 播放', '▶ Play');
  const text = `${fmtTaipei(ms)}${L('（', ' (')}${Math.round((Date.now() - ms) / 3600e3 * 10) / 10}${L(' 小時前）', ' h ago)')}`;
  if ($('replay-time').textContent !== text) $('replay-time').textContent = text;
}

// tickSlow 每 250 毫秒呼叫
function updateReplay() {
  if (!replay) return;
  replayPos.max = String(Date.now());
  if (clockMs() >= Date.now()) { exitReplay(); return; } // 播到現在了，回到即時
  if (Date.now() - historyAt > 5 * 60e3) loadHistory(); // 回放中也有新的雲圖進來
  renderReplay();
}

$('replay-toggle').addEventListener('click', () => ($('replay-bar').hidden ? startReplay() : exitReplay()));
$('replay-exit').addEventListener('click', exitReplay);
replayPlay.addEventListener('click', () => setReplayPlaying(!replay?.playing));
replaySpeed.addEventListener('change', () => {
  if (!replay) return;
  replay.speed = Number(replaySpeed.value);
  if (replay.playing) setSim(replay.speed);
});
replayPos.addEventListener('pointerdown', () => { replayDragging = true; });
window.addEventListener('pointerup', () => { replayDragging = false; });
replayPos.addEventListener('input', () => {
  if (replay) setSim(replay.playing ? replay.speed : 0, Number(replayPos.value));
});

// 斜看（太空俯瞰）：OrbitControls 讓鏡頭永遠朝地心；每幀在 controls.update() 之後再轉。
// heading = 朝向（0 = 北，正值往左轉），tilt = 從正下方往前抬起的角度。
// 按住右鍵或 Shift＋左鍵拖曳：上下改 tilt、左右改 heading。高空時斜看沒有意義，可抬起的角度跟著變小。
let tilt = 0, heading = 0, tiltDrag = null;
const TILT_MAX = 88 * DEG, TILT_PER_PX = 0.25 * DEG;
function maxTilt(altKm) {
  return TILT_MAX * (1 - THREE.MathUtils.smoothstep(altKm, 3000, 8000));
}
canvas.addEventListener('pointerdown', (e) => {
  if (view !== 'space' || otherView() || !(e.button === 2 || (e.button === 0 && e.shiftKey))) return;
  tiltDrag = { x: e.clientX, y: e.clientY, tilt, heading };
  controls.enabled = false; // 不要同時轉動地球
});
window.addEventListener('pointermove', (e) => {
  if (!tiltDrag) return;
  const altKm = (camera.position.length() - 1) * EARTH_KM;
  tilt = THREE.MathUtils.clamp(tiltDrag.tilt - (e.clientY - tiltDrag.y) * TILT_PER_PX, 0, maxTilt(altKm));
  heading = tiltDrag.heading - (e.clientX - tiltDrag.x) * TILT_PER_PX;
});
window.addEventListener('pointerup', () => {
  if (!tiltDrag) return;
  tiltDrag = null;
  controls.enabled = view === 'space' && !otherView();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// 按住滾輪（中鍵）拖曳：整個畫面跟著滑鼠平移（太空俯瞰）。用 camera.setViewOffset 把投影往旁邊移，
// 鏡頭仍然對著地心，所以縮放、旋轉、斜看、標籤都不受影響；重置視角歸零。
function applyPan() {
  const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
  if (panX || panY) camera.setViewOffset(w, h, panX, panY, w, h);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 1 || view !== 'space' || otherView()) return;
  e.preventDefault(); // 不要出現瀏覽器的自動捲動
  endFly();
  panDrag = { x: e.clientX, y: e.clientY, panX, panY };
});
canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
window.addEventListener('pointermove', (e) => {
  if (!panDrag) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  panX = THREE.MathUtils.clamp(panDrag.panX - (e.clientX - panDrag.x), -w * 0.45, w * 0.45);
  panY = THREE.MathUtils.clamp(panDrag.panY - (e.clientY - panDrag.y), -h * 0.45, h * 0.45);
  applyPan();
});
window.addEventListener('pointerup', () => { panDrag = null; });

function applyTilt() {
  const altKm = (camera.position.length() - 1) * EARTH_KM;
  tilt = Math.min(tilt, maxTilt(altKm));
  if (tilt === 0 && !tiltDrag) heading = 0;
  if (heading) camera.rotateZ(heading);
  if (tilt) camera.rotateX(tilt);
  camera.updateMatrixWorld();
}

const MOON_KM = 1737.4;
function renderAltitude() {
  let text = '';
  if (lunarOn() && !skyOn()) {
    // 月球視角：鏡頭離月面的高度（場景單位 1 = 月球半徑，月球在原點）
    const altKm = (lunar.camera.position.length() - 1) * MOON_KM;
    text = `${L('鏡頭離月面', 'Camera above the Moon')} ${altKm < 100 ? altKm.toFixed(1) : Math.round(altKm).toLocaleString()} km`;
  } else if (solarOn() && !skyOn()) {
    // 太陽系：鏡頭離太陽的距離。畫面是開根號比例，用同一個比例換回 AU（和行星的距離可以直接比）
    const au = solar.cameraAu();
    const yi = au * 1.496; // 1 AU ≈ 1.496 億 km
    text = isEn
      ? `Camera ${au < 10 ? au.toFixed(2) : au.toFixed(1)} AU from the Sun (about ${Math.round(au * 149.6).toLocaleString()} million km)`
      : `鏡頭離太陽 ${au < 10 ? au.toFixed(2) : au.toFixed(1)} AU（約 ${yi < 100 ? yi.toFixed(1) : Math.round(yi).toLocaleString()} 億 km）`;
  } else if (view === 'space' && !otherView()) {
    const altKm = (camera.position.length() - 1) * EARTH_KM;
    text = `${L('鏡頭高度', 'Camera altitude')} ${altKm < 100 ? altKm.toFixed(1) : Math.round(altKm).toLocaleString()} km`;
    if (tilt > 0.5 * DEG) {
      const az = ((-heading / DEG) % 360 + 360) % 360;
      text += L(`・抬頭 ${Math.round(tilt / DEG)}°・朝${compassName(az)}（${Math.round(az)}°）`, ` · tilt ${Math.round(tilt / DEG)}° · facing ${compassName(az)} (${Math.round(az)}°)`);
    }
  }
  const el = $('altitude');
  if (el.textContent !== text) el.textContent = text;
}

let taiwanTiles = null, photoTiles = null;
const tilesCenter = new THREE.Vector3();
// 太空俯瞰：依高度調整拉近範圍、縮放和旋轉速度、近裁切面
function adjustSpaceCamera() {
  const dist = camera.position.length(), alt = dist - 1;
  const ang = Math.acos(THREE.MathUtils.clamp(camera.position.dot(tilesCenter) / dist, -1, 1)) / DEG;
  const t = taiwanTiles ? THREE.MathUtils.smoothstep(ang, CLOSE_ZONE_DEG, FAR_ZONE_DEG) : 1;
  controls.minDistance = 1 + (CLOSE_MIN_KM + (FAR_MIN_KM - CLOSE_MIN_KM) * t) / EARTH_KM;
  // 滾輪每一格改變的距離和高度成正比；離地 1274 km 以上和以前一樣
  controls.zoomSpeed = Math.min(1, (6 * alt) / dist);
  // 拉近時拖曳要讓地面跟著滑鼠走：拖曳整個畫面高度 = 轉 2π × rotateSpeed，
  // 畫面高度看到的地面約 2 × alt × tan(22.5°) = 0.83 × alt（弧度），所以 rotateSpeed ≈ 0.13 × alt。
  // 拉遠時（alt > 約 1.4）回到 1
  controls.rotateSpeed = Math.min(1, 0.132 * alt * (1 + 3 * alt));
  const near = THREE.MathUtils.clamp(alt * 0.3, 5e-6, 0.05);
  // 遠裁切面：平常 400；拉遠看月球軌道時跟著放大，月亮、太陽、星空才不會被切掉
  const far = Math.max(400, dist * 2.5 + 100);
  if (Math.abs(near - camera.near) > near * 0.2 || Math.abs(far - camera.far) > far * 0.05) {
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
  }
  // 拉近到高解析影像看得清楚時，粗略的台灣輪廓線反而擋住海岸線
  taiwanGroup.visible = bordersOn && alt > 400 / EARTH_KM;
}

function frame() {
  const ms = clockMs();
  stormAudio.setActive(stormOn && view === 'sky' && !otherView() && !document.hidden);
  stormAudio.setRain(storm.rain);
  // 太陽系、月球視角看不到地球畫面，但右邊清單的仰角、方位還是要更新
  // 上方太陽、月亮的仰角方位也一樣
  if (otherView()) {
    updateSun(ms);
    for (const s of sats.values()) updateSat(s, ms);
    sunMoon.update(ms, earthUniforms.sunDir.value, camera, canvas.clientHeight, view === 'sky');
  }
  if (skyOn()) {
    applyTurn();
    skyView.update(ms);
    renderConstellations();
    renderSkyMarks();
    renderAltitude(); // 月球、行星仰望沒有鏡頭高度（清空，才不會留著月球視角的高度）
    renderer.render(skyView.scene, skyView.camera);
    requestAnimationFrame(frame);
    return;
  }
  if (solarOn()) {
    solar.update(ms);
    renderConstellations();
    renderSkyMarks();
    renderAltitude();
    renderer.render(solar.scene, solar.camera);
    requestAnimationFrame(frame);
    return;
  }
  if (lunarOn()) {
    lunar.update(ms);
    updateComets(ms, true);
    if (meteorsOn || lunarFlashes) (lunarFlashes ??= new ImpactFlashes(lunar.moon)).update(ms, lunar.camera.position, lunar.sunDir, meteorsOn, renderer.getPixelRatio());
    renderConstellations();
    renderSkyMarks();
    renderAltitude();
    renderer.render(lunar.scene, lunar.camera);
    requestAnimationFrame(frame);
    return;
  }
  updateSun(ms);
  for (const s of sats.values()) updateSat(s, ms);
  starlink.hidden = !satsOn;
  starlink.update(ms, up, sim ? Math.max(1, sim.speed) : 1);
  applySpin(ms);
  if (view === 'space') {
    applyFly();
    adjustSpaceCamera();
    controls.update();
    autoSolar();
    applyTilt();
    taiwanTiles?.update();
    photoTiles?.update();
  } else { applyTurn(); aimSky(); }
  weather.update(view === 'space' && !hiddenByEarth(up.clone().multiplyScalar(1.001)));
  clouds.setForecast(ms, Boolean(sim)); // 每幀更新外推時間，高倍速時雲才會連續移動
  renderAltitude();
  updateStationTip();
  starlink.updateModels(camera, canvas.clientHeight, earthUniforms.sunDir.value);
  sunMoon.update(ms, earthUniforms.sunDir.value, camera, canvas.clientHeight, view === 'sky');
  // 背景星空跟著鏡頭走、放在遠裁切面附近：拉遠時鏡頭才不會跑出星空球、星星跑到地球前面
  stars.position.copy(camera.position);
  stars.scale.setScalar(camera.far * 0.8);
  stars.rotation.y = -sgp4.gstime(new Date(ms));
  updateSkyLight();
  meteors.update(ms, up, view === 'sky', skyGlow, renderer.getPixelRatio());
  geomag.update(geomagOn && view === 'space', earthUniforms.sunDir.value);
  aurora.update({
    on: auroraOn, space: view === 'space', sunDir: earthUniforms.sunDir.value, kp: auroraKp(),
    sky: view === 'sky' && siteKey === 'taiwan' ? auroraSkyStrength() * (1 - skyGlow) : 0,
    real: view === 'sky' && siteKey !== 'taiwan' ? 1 - skyGlow : 0, camera, up, east, north, // 台灣離極光橢圓太遠，不用算
  });
  placeMagPoles();
  storm.update({
    on: stormOn && view === 'sky', camera, up, east, north, sunEl: skySunEl,
    width: canvas.clientWidth * renderer.getPixelRatio(), height: canvas.clientHeight * renderer.getPixelRatio(),
  });
  flyClouds.update({ on: view === 'space' && camFly?.dur === GO_HOME_FLY_MS, camera, home: homePos, sunDir: earthUniforms.sunDir.value, earthKm: EARTH_KM });
  skyFx.update({ sky: view === 'sky', camera, up, east, north, sunDir: earthUniforms.sunDir.value, sunEl: skySunEl });
  updateComets(ms);
  updateLabels();
  renderConstellations();
  renderSkyMarks();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// 天空亮度：太空俯瞰是全黑的太空；仰望時依太陽仰角（−18° 天文曙暮光 → 地平線上）調亮天空、藏星星
function updateSkyLight() {
  skyDome.visible = view === 'sky';
  if (view !== 'sky') { skyGlow = 0; sunMoon.moonUniforms.skyGlow.value = 0; setSkyBrightness(stars, { glow: 0 }); return; }
  ground.position.copy(camera.position);
  ground.scale.setScalar(camera.far * 0.6);
  ground.quaternion.setFromUnitVectors(Y_AXIS, up);
  const sunEl = lookFromTaiwan(sunMoon.sunPos).el;
  const glow = THREE.MathUtils.smoothstep(sunEl, -18, -1);
  skyGlow = glow;
  skySunEl = sunEl;
  sunMoon.moonUniforms.skyGlow.value = glow; // 天越亮，月亮暗面越透明
  setSkyBrightness(stars, { glow, twinkle: true, time: performance.now() / 1000, zenith: up });
  skyDome.position.copy(camera.position);
  skyDome.scale.setScalar(camera.far * 0.5);
  const u = skyDome.material.uniforms;
  u.up.value.copy(up);
  u.sunDir.value.copy(sunMoon.sunPos).sub(camera.position).normalize();
  u.sunEl.value = sunEl;
  scene.background = SPACE_BG; // 天空由 skyDome 畫
}

function showKeyNotice(reason) {
  const n = $('notice');
  n.hidden = false;
  n.replaceChildren();
  const h = document.createElement('h3');
  h.textContent = reason;
  const p1 = document.createElement('p');
  p1.append(L('到 ', 'Sign up at '));
  const a = document.createElement('a');
  a.href = 'https://www.n2yo.com/api/';
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = 'n2yo.com/api';
  p1.append(a, L(' 註冊，在個人資料頁產生 API Key，填進程式資料夾裡的 .env 檔（沒有的話把 .env.example 複製成 .env）：', ', create an API key on your profile page and put it in the .env file in the program folder (copy .env.example to .env if missing):'));
  const code = document.createElement('code');
  code.textContent = L('N2YO_API_KEY=你的金鑰', 'N2YO_API_KEY=your-key');
  const p2 = document.createElement('p');
  p2.textContent = L('存檔後重新整理此頁即可，不用重新啟動。', 'Save it and reload this page; no restart needed.');
  n.append(h, p1, code, p2);
}

async function start() {
  const config = await api('/api/config');
  observer = config.observer;
  if (isEn && observer.name === '台灣') observer = { ...observer, name: 'Taiwan' };
  homeObserver = { ...observer };
  if (config.version) $('version').textContent = `v${config.version}`;
  observerGd = { latitude: observer.lat * DEG, longitude: observer.lng * DEG, height: (observer.alt || 0) / 1000 };
  buildObserver();
  if (config.twTiles) {
    const tw = config.twTiles;
    geoToVec(tw.south + tw.size / 2, tw.west + tw.size / 2, 0, tilesCenter);
    const credit = $('credit');
    const link = credit.querySelector('a');
    link.textContent = `${L('台灣影像：', 'Taiwan imagery: ')}${tw.credit}`;
    link.href = tw.creditUrl;
    // 航照出處另外一行，只在航照圖塊顯示時出現
    const photoLink = document.createElement('a');
    photoLink.target = '_blank'; photoLink.rel = 'noopener';
    photoLink.textContent = PHOTO_CREDIT; photoLink.href = PHOTO_CREDIT_URL;
    photoLink.hidden = true;
    photoLink.style.display = 'block';
    credit.append(photoLink);
    let twOn = false, photoOn = false;
    const showCredit = () => { credit.hidden = !(twOn || photoOn); photoLink.hidden = !photoOn; };
    taiwanTiles = new TaiwanTiles({
      scene, camera, renderer, geoToVec, earthUniforms, shadeGlsl: EARTH_SHADE, config: tw,
      onCredit: (on) => { twOn = on; showCredit(); },
    });
    photoTiles = new PhotoTiles({
      scene, camera, renderer, geoToVec, earthUniforms, shadeGlsl: EARTH_SHADE,
      bounds: tw, seaMask: taiwanTiles.material.uniforms.seaMask,
      onCredit: (on) => { photoOn = on; showCredit(); },
    });
  }
  taiwanLabel = makeLabel('place', observer.name);
  if (config.home) {
    homeLabel = makeLabel('place home', config.home.name);
    homePos = geoToVec(config.home.lat, config.home.lng, 0);
    // 點水滴圖標 = 音控的 My Home（停止自轉、飛到家上空）
    homeLabel.title = L('飛到家上空', 'Fly above home');
    homeLabel.addEventListener('click', goHome);
  }
  for (const [text, az] of [[L('北', 'N'), 0], [L('東', 'E'), 90], [L('南', 'S'), 180], [L('西', 'W'), 270]]) {
    compassLabels.push({
      el: makeLabel('compass', text),
      world: up.clone().multiplyScalar(1.0015).addScaledVector(skyDirection(az, 3), 30),
    });
  }
  resize();
  loadCoastline();
  homeSpace();
  savedSpacePos = camera.position.clone();
  const params = new URLSearchParams(location.search);
  setView(params.get('view') === 'sky' ? 'sky' : 'space');
  if (params.get('tab') === 'passes') setTab('passes');
  let starlinkOn = params.get('starlink') === '1';
  try { starlinkOn ||= localStorage.getItem(STARLINK_KEY) === '1'; } catch { /* optional */ }
  if (starlinkOn) setStarlink(true);
  let cloudsOn = params.get('clouds') === '1';
  try { cloudsOn ||= localStorage.getItem(CLOUDS_KEY) === '1'; } catch { /* optional */ }
  if (cloudsOn) setClouds(true);
  let weatherOn = params.get('weather') === '1';
  try { weatherOn ||= localStorage.getItem(WEATHER_KEY) === '1'; } catch { /* optional */ }
  if (weatherOn) setWeather(true);
  let gridOn = params.get('grid') === '1';
  try { gridOn ||= localStorage.getItem(GRID_KEY) === '1'; } catch { /* optional */ }
  let altAzStart = params.get('altaz') !== '0';
  if (!params.has('altaz')) try { if (localStorage.getItem(ALTAZ_KEY) === '0') altAzStart = false; } catch { /* optional */ }
  setAltAz(altAzStart);
  setHorizon(loadToggle(HORIZON_KEY, 'horizon'));
  if (gridOn) setGraticule(true);
  setSats(loadToggle(SATS_KEY, 'sats'));
  setOrbits(loadToggle(ORBITS_KEY, 'orbits'));
  setBorders(loadToggle(BORDERS_KEY, 'borders'));
  setLandmarks(loadToggle(LANDMARKS_KEY, 'landmarks'));
  setPlaceNames(loadToggle(PLACE_NAMES_KEY, 'names'));
  setMilkyWayOn(loadToggle(MILKY_WAY_KEY, 'milkyway'));
  setHintOn(loadToggle(HINT_KEY, 'hint'));
  setCursorOn(loadToggle(CURSOR_KEY, 'cursor'));
  let constStart = params.get('constellations') === '1';
  try { constStart ||= localStorage.getItem(CONST_KEY) === '1'; } catch { /* optional */ }
  setConstOn(constStart);
  let shadeOn = params.get('shade') === '1';
  try { shadeOn ||= localStorage.getItem(SHADE_KEY) === '1'; } catch { /* optional */ }
  if (shadeOn) setShadeBoost(true);
  let spinOn = params.get('spin') === '1';
  try { spinOn ||= localStorage.getItem(SPIN_KEY) === '1'; } catch { /* optional */ }
  if (spinOn) setSpin(true);
  let meteorsStart = params.get('meteors') === '1';
  try { meteorsStart ||= localStorage.getItem(METEORS_KEY) === '1'; } catch { /* optional */ }
  if (meteorsStart) setMeteorsOn(true);
  let geomagStart = params.get('geomag') === '1';
  try { geomagStart ||= localStorage.getItem(GEOMAG_KEY) === '1'; } catch { /* optional */ }
  if (geomagStart) setGeomagOn(true);
  let auroraStart = params.get('aurora') === '1';
  try { auroraStart ||= localStorage.getItem(AURORA_KEY) === '1'; } catch { /* optional */ }
  if (auroraStart) setAuroraOn(true);
  let stormStart = params.get('storm') === '1';
  try { stormStart ||= localStorage.getItem(STORM_KEY) === '1'; } catch { /* optional */ }
  if (stormStart) setStormOn(true);
  for (const [kind, f] of Object.entries(SKY_FX)) {
    let on = params.get(f.param) === '1';
    try { on ||= localStorage.getItem(f.key) === '1'; } catch { /* optional */ }
    if (on) setSkyFx(kind, true);
  }
  const siteParam = params.get('site');
  if (EARTH_SITES[siteParam]) { setSite(siteParam); if (!auroraOn) setAuroraOn(true); syncSky(); }
  let cometsStart = params.get('comets') === '1';
  try { cometsStart ||= localStorage.getItem(COMETS_KEY) === '1'; } catch { /* optional */ }
  if (cometsStart) setCometsOn(true);
  if (params.get('solar') === '1') setSolar(true);
  if (params.get('lunar') === '1') setLunar(true);
  startupMusic();
  updateReplayButton();

  loadIds().forEach(createSat);
  renderCount();
  polling = config.hasKey;
  if (!config.hasKey) showKeyNotice(L('尚未設定 N2YO API Key', 'N2YO API key not set'));
  tickSlow();
  setInterval(tickSlow, 250); // 4 Hz so the clock and list keep up at 200×
  frame();
}

start().catch((err) => {
  console.error(err);
  const n = $('notice');
  n.hidden = false;
  n.textContent = `${L('啟動失敗：', 'Start-up failed: ')}${err.message}`;
});

// 給 voice.js（音控）用的功能
window.kolob = { goHome, simStep, simSet, faceDir, rainbowNote };
