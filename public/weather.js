// 溫度／風圖層：氣象署約 360 個測站的即時觀測（/api/weather）。
// 每站一個依溫度上色的點，加一支實心箭頭表示風往哪裡吹：依風速分小（綠）、中（藍）、大（黃）三級，
// 越大越粗越長；顏色從箭尾往箭頭漸亮，還有一道光沿著箭頭方向流動。
// 點和箭頭都固定畫面像素大小（每幀依鏡頭到台灣的距離換算），拉遠時不會糊成一團就淡出。
import * as THREE from 'three';
import { L } from './i18n.js';

const EARTH_KM = 6371;
const REFRESH_MS = 5 * 60e3;   // 測站每 10 分鐘更新，伺服器快取 3 分鐘
const ALT_KM = 0.3;            // 稍微離地，避免和地面圖塊互相閃爍
const POINT_PX = 10;
const ARROW_PX_PER_MS = 4;     // 每 1 m/s 多少像素（拉近時；拉遠時和點一起縮小，最小 45%）
const FULL_SIZE_KM_PER_PX = 1.5;
const ARROW_MAX_MS = 20;       // 超過的畫一樣長
const SHOW_KM_PER_PX = [3, 6]; // 每像素幾公里：3 以下完整顯示，6 以上不顯示
// 風速分級（m/s）：蒲福風級 0–2 小、3–4 中、5 級以上大
export const WIND_CLASSES = [
  { max: 3.4, name: '小', color: '#4ade80', width: 1 },
  { max: 8, name: '中', color: '#4da3ff', width: 1.6 },
  { max: Infinity, name: '大', color: '#ffd23f', width: 2.3 },
];
export function windClass(ms) { return WIND_CLASSES.find((c) => ms < c.max); }
const ARROW_WIDTH_PX = 2.2;    // 小風箭桿寬（像素），中、大依 width 倍數
const VERTS_PER_ARROW = 9;     // 箭桿 2 個三角形 + 箭頭 1 個
export const TEMP_MIN = 0, TEMP_MAX = 35;

// 溫度顏色：0°C 藍 → 青 → 綠 → 黃 → 35°C 紅
export function tempColor(t, out = new THREE.Color()) {
  const x = THREE.MathUtils.clamp((t - TEMP_MIN) / (TEMP_MAX - TEMP_MIN), 0, 1);
  return out.setHSL((1 - x) * 0.66, 0.9, 0.55, THREE.SRGBColorSpace);
}

function geoToVec(lat, lng, altKm, out = new THREE.Vector3()) {
  const r = 1 + altKm / EARTH_KM;
  const la = THREE.MathUtils.degToRad(lat), lo = THREE.MathUtils.degToRad(lng);
  return out.set(r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), -r * Math.cos(la) * Math.sin(lo));
}

export class WeatherLayer {
  constructor(scene, camera, renderer) {
    this.camera = camera;
    this.renderer = renderer;
    this.enabled = false;
    this.status = '';
    this.obsTime = null;      // Date
    this.stations = [];
    this.live = null;         // { stations, obsTime } 即時觀測
    this.shown = null;        // 目前畫的那一組（live 或某一格歷史）
    this.days = new Map();    // 日期 -> { stations, frames } | 'loading' | 'failed'（回放用）
    this.opacity = 1;         // 外部設定（資料太舊時調淡）
    this.timer = 0;
    this.arrowScale = 0;      // 目前箭頭用的「每 m/s 幾公里」，差太多才重建

    this.group = new THREE.Group();
    this.group.visible = false;
    this.group.renderOrder = 30;
    scene.add(this.group);

    this.pointMat = new THREE.PointsMaterial({
      size: POINT_PX, sizeAttenuation: false, vertexColors: true,
      transparent: true, depthTest: false, depthWrite: false,
      map: makeDotTexture(), alphaTest: 0.05,
    });
    this.arrowMat = makeArrowMaterial();
    this.points = null;
    this.arrows = null;
    this.center = geoToVec(23.7, 121, 0);
  }

  enable() {
    if (this.enabled) return;
    this.enabled = true;
    this.load();
    this.timer = setInterval(() => this.load(), REFRESH_MS);
  }

  disable() {
    this.enabled = false;
    clearInterval(this.timer);
    this.group.visible = false;
    this.days.clear();
  }

  async load() {
    if (!this.stations.length) this.status = L('測站資料下載中…', 'Downloading station data…');
    try {
      const res = await fetch('/api/weather');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const wasLive = !this.shown || this.shown === this.live;
      this.live = { stations: data.stations, obsTime: data.obsTime ? new Date(data.obsTime) : null };
      this.status = '';
      if (wasLive) this.display(this.live);
    } catch (err) {
      if (!this.stations.length) this.status = `${L('測站資料讀取失敗：', 'Station data failed: ')}${err.message}`;
    }
  }

  display(entry) {
    if (entry === this.shown) return;
    this.shown = entry;
    this.stations = entry.stations;
    this.obsTime = entry.obsTime;
    this.build();
  }

  // 回放：tickSlow 呼叫。days = /api/history 的 weather（[{ t: 台灣 00:00, file: 日期 }]）。
  // 模擬到過去時畫 t ≤ ms 的最後一格歷史觀測；即時、或比即時觀測還晚就畫即時資料。
  showAt(ms, days, simulating) {
    if (!this.enabled) return;
    const liveT = this.live?.obsTime?.getTime() ?? Infinity;
    if (!simulating || !days.length || ms >= liveT) { if (this.live) this.display(this.live); return; }
    const day = taipeiDate(ms);
    const want = [day, taipeiDate(ms - 86400e3)]; // 剛過午夜時，最後一格在前一天
    for (const d of want) if (days.some((x) => x.file === d)) this.loadDay(d);
    let best = null;
    for (const d of want) {
      const data = this.days.get(d);
      if (!data || typeof data === 'string') continue;
      for (const f of data.frames) {
        if (f.t > ms) break;
        if (!best || f.t > best.f.t) best = { f, data };
      }
      if (best) break; // 當天有就不用看前一天
    }
    if (!best) {
      // 還沒載入或那段時間沒資料：比最早的資料還早就用最早一格（app.js 會調淡註明）
      const first = this.days.get(days[0].file);
      if (first && typeof first !== 'string' && first.frames.length && ms < first.frames[0].t) {
        best = { f: first.frames[0], data: first };
      }
    }
    if (best) this.display(frameEntry(best.data, best.f));
  }

  async loadDay(day) {
    if (this.days.has(day)) return;
    this.days.set(day, 'loading');
    try {
      const res = await fetch(`/api/weather/history/${day}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!this.enabled) return;
      data.entries = new Map(); // 每格只建一次，display() 才能用 === 判斷有沒有換
      this.days.set(day, data);
      while (this.days.size > 3) this.days.delete(this.days.keys().next().value);
    } catch (err) {
      console.warn(`讀取 ${day} 的測站資料失敗`, err);
      if (this.enabled) this.days.set(day, 'failed');
    }
  }

  // 滑鼠位置（client 座標）最近的測站，要在點的半徑 + 4 像素內；圖層沒顯示時回傳 null
  pick(clientX, clientY) {
    if (!this.group.visible || !this.stations.length) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const r = this.pointMat.size / 2 + 4;
    const v = new THREE.Vector3();
    let best = null;
    for (const s of this.stations) {
      if (s.temp === null && s.wspd === null) continue;
      geoToVec(s.lat, s.lon, ALT_KM, v).project(this.camera);
      if (v.z > 1) continue;
      const d = Math.hypot(rect.left + ((v.x + 1) / 2) * rect.width - clientX, rect.top + ((1 - v.y) / 2) * rect.height - clientY);
      if (d <= r && (!best || d < best.d)) best = { s, d };
    }
    return best?.s ?? null;
  }

  // 依溫度、風速統計，給資訊列用
  summary() {
    let lo = null, hi = null, windy = null;
    for (const s of this.stations) {
      if (s.temp !== null) {
        if (!lo || s.temp < lo.temp) lo = s;
        if (!hi || s.temp > hi.temp) hi = s;
      }
      if (s.wspd !== null && (!windy || s.wspd > windy.wspd)) windy = s;
    }
    return { lo, hi, windy };
  }

  build() {
    for (const o of [this.points, this.arrows]) {
      if (o) { this.group.remove(o); o.geometry.dispose(); }
    }
    const pos = [], col = [];
    const c = new THREE.Color(), v = new THREE.Vector3();
    for (const s of this.stations) {
      if (s.temp === null) continue;
      geoToVec(s.lat, s.lon, ALT_KM, v);
      pos.push(v.x, v.y, v.z);
      tempColor(s.temp, c);
      col.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.points = new THREE.Points(g, this.pointMat);
    this.points.renderOrder = 31;
    this.points.frustumCulled = false;

    // 箭頭：每站 9 個頂點（三角形），位置每幀依縮放改；顏色和沿箭頭的位置 along（0 箭尾 → 1 箭尖）固定
    const windy = this.stations.filter((s) => s.wspd !== null && s.wdir !== null && s.wspd > 0);
    this.windStations = windy;
    const n = windy.length * VERTS_PER_ARROW;
    const colors = new Float32Array(n * 3), along = new Float32Array(n);
    // 箭桿 h0 h1 t0 / h1 t1 t0（h = 箭尾、t = 箭桿末端），箭頭 L R tip
    const ALONG = [0, 0, 0.72, 0, 0.72, 0.72, 0.72, 0.72, 1];
    windy.forEach((s, k) => {
      c.set(windClass(s.wspd).color);
      c.convertSRGBToLinear();
      for (let j = 0; j < VERTS_PER_ARROW; j++) {
        const i = k * VERTS_PER_ARROW + j;
        colors.set([c.r, c.g, c.b], i * 3);
        along[i] = ALONG[j];
      }
    });
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    ag.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    ag.setAttribute('along', new THREE.BufferAttribute(along, 1));
    this.arrows = new THREE.Mesh(ag, this.arrowMat);
    this.arrows.renderOrder = 30;
    this.arrows.frustumCulled = false;
    this.arrowScale = 0;
    this.group.add(this.arrows, this.points);
  }

  // 每幀呼叫。visible：外部判斷（太空俯瞰、台灣在地球正面）
  update(visible) {
    if (!this.enabled || !this.points || !visible) { this.group.visible = false; return; }
    const dist = this.camera.position.distanceTo(this.center);
    const pxScale = (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.renderer.domElement.clientHeight);
    const kmPerPx = dist * pxScale * EARTH_KM;
    const [a, b] = SHOW_KM_PER_PX;
    const fade = 1 - THREE.MathUtils.smoothstep(kmPerPx, a, b);
    this.group.visible = fade > 0.01;
    if (!this.group.visible) return;
    this.pointMat.opacity = fade * this.opacity;
    this.arrowMat.uniforms.opacity.value = 0.95 * fade * this.opacity;
    this.arrowMat.uniforms.time.value = performance.now() / 1000;
    // 拉遠時測站擠在一起，點和箭頭跟著縮小
    const k = THREE.MathUtils.clamp(FULL_SIZE_KM_PER_PX / kmPerPx, 0.45, 1);
    this.pointMat.size = POINT_PX * k;
    const scale = kmPerPx * ARROW_PX_PER_MS * k; // 每 m/s 幾公里
    if (Math.abs(scale - this.arrowScale) > this.arrowScale * 0.03) {
      this.layoutArrows(scale, (kmPerPx * this.pointMat.size) / 2, kmPerPx * ARROW_WIDTH_PX * Math.max(k, 0.7));
    }
  }

  // 箭頭從點的邊緣開始（baseKm = 點的半徑），微風也看得到；widthKm = 小風箭桿寬
  layoutArrows(kmPerMs, baseKm, widthKm) {
    this.arrowScale = kmPerMs;
    const arr = this.arrows.geometry.attributes.position;
    const p = new THREE.Vector3(), e = new THREE.Vector3(), n = new THREE.Vector3(), up = new THREE.Vector3();
    const dir = new THREE.Vector3(), side = new THREE.Vector3(), v = new THREE.Vector3();
    const Y = new THREE.Vector3(0, 1, 0);
    let i = 0;
    // 從測站點 p 沿 dir 走 a、往 side 走 b（都是公里）
    const put = (a, b) => {
      v.copy(p).addScaledVector(dir, a / EARTH_KM).addScaledVector(side, b / EARTH_KM);
      arr.setXYZ(i++, v.x, v.y, v.z);
    };
    for (const s of this.windStations) {
      geoToVec(s.lat, s.lon, ALT_KM, p);
      up.copy(p).normalize();
      e.crossVectors(Y, up).normalize(); // 東
      n.crossVectors(up, e);             // 北
      // 氣象的風向是「從哪裡吹來」，箭頭畫往下風處
      const to = THREE.MathUtils.degToRad(s.wdir + 180);
      dir.copy(n).multiplyScalar(Math.cos(to)).addScaledVector(e, Math.sin(to));
      side.crossVectors(up, dir);
      const cls = windClass(s.wspd);
      const w = (widthKm * cls.width) / 2;               // 箭桿半寬
      const len = Math.min(s.wspd, ARROW_MAX_MS) * kmPerMs * (0.8 + cls.width * 0.2);
      const head = Math.min(len * 0.55, Math.max(w * 4, kmPerMs * 2.5));
      const a0 = baseKm, a1 = baseKm + len - head, a2 = baseKm + len;
      const hw = Math.max(w * 2.4, head * 0.55);         // 箭頭半寬
      put(a0, -w); put(a0, w); put(a1, -w);
      put(a0, w); put(a1, w); put(a1, -w);
      put(a1, -hw); put(a1, hw); put(a2, 0);
    }
    arr.needsUpdate = true;
  }
}

// 箭頭材質：顏色從箭尾（暗、半透明）往箭尖漸亮偏白，另有一道亮光沿箭頭方向流動
function makeArrowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { opacity: { value: 1 }, time: { value: 0 } },
    vertexShader: /* glsl */`
      attribute vec3 color;
      attribute float along;
      varying vec3 vColor;
      varying float vAlong;
      void main() {
        vColor = color;
        vAlong = along;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float opacity;
      uniform float time;
      varying vec3 vColor;
      varying float vAlong;
      void main() {
        float t = vAlong;
        vec3 col = mix(vColor * 0.45, mix(vColor, vec3(1.0), 0.3), t);
        float f = fract(t - time * 0.9);                       // 往箭尖方向流動
        float glow = smoothstep(0.0, 0.12, f) * (1.0 - smoothstep(0.12, 0.32, f));
        col += vColor * glow * 0.9 + glow * 0.25;
        float a = (0.35 + 0.65 * t) * opacity;
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  });
}

// 台灣日期（UTC+8），和 collector.js 的檔名一樣
function taipeiDate(ms) {
  return new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
}

// 一格歷史觀測 → 和即時資料一樣的 { stations, obsTime }
function frameEntry(data, f) {
  let e = data.entries.get(f.t);
  if (!e) {
    const fields = data.fields || ['temp', 'wdir', 'wspd'];
    const n = fields.length;
    const stations = data.stations.map((s, i) => {
      const st = { ...s, t: f.t };
      fields.forEach((k, j) => { st[k] = f.v[i * n + j]; });
      return st;
    }).filter((s) => s.temp !== null || s.wspd !== null);
    e = { stations, obsTime: new Date(f.t) };
    data.entries.set(f.t, e);
  }
  return e;
}

// 圓點貼圖（有深色外框，在亮的地面上也看得清楚）
function makeDotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  g.beginPath();
  g.arc(16, 16, 14, 0, Math.PI * 2);
  g.fillStyle = 'rgba(0,0,0,0.75)';
  g.fill();
  g.beginPath();
  g.arc(16, 16, 10.5, 0, Math.PI * 2);
  g.fillStyle = '#fff';
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
