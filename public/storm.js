// 烏雲閃電（地球仰望）：會飄動的雲層、地平線附近的霧氣、雲裡的閃電、劈下來的雷電，閃電之後開始下雨。
// - 雲：跟著鏡頭的半球（BackSide），shader 把視線投影到「雲底平面」（離地 1 單位高的水平面）取 fbm 雜訊，
//   所以頭頂的雲大、往地平線越擠越小，像真的雲層。厚的地方雲底比較暗（積雨雲），夜晚雲底被都市光害照成暗橘灰。
// - 霧氣：越接近地平線越濃，遮住低空的星星；下雨時更濃。
// - 閃電：先決定距離（0.6–9 km），雲底約 2.5 km 高，所以近的出現在高仰角、遠的貼近地平線。
//   落雷（六成）：主幹＋好幾條往下的分岔，第一下整棵亮，之後的回擊只剩主幹（真實的閃電就是這樣）；
//   雲間閃電：沿著雲底橫向爬的枝狀閃電。閃光照亮雲時，光沿著雲的紋路散開（薄的地方透光、縫隙比較暗），不是一團圓光。
//   雷電畫成一條連續的帶子（自己的 shader，接點用斜接），不會在每個轉折點疊出亮點。
// - 雨：第一次落雷後幾秒開始下，15 秒內變大；雨絲是鏡頭附近的線段，往下落、被風吹斜，閃電時被照亮。
// - 聲音（storm-audio.js）由 onThunder(距離 km, 種類) 通知 app.js。
// 顏色是直接寫的 sRGB 值，和 app.js 的 skyDome 一樣。
import * as THREE from 'three';

const DEG = Math.PI / 180;
const CLOUD_BASE_KM = 2.5;   // 雲底高度：閃電距離 → 仰角
const SOUND_KMS = 0.343;     // 聲速（km/秒）：雷聲延遲
const MAX_BOLT_PTS = 1400;   // 雷電帶子最多幾個點（主幹＋分岔加起來）
const RAIN_DROPS = 5000;

const cloudFragment = /* glsl */ `
  uniform vec3 up, east, north;
  uniform float time, cover, day, flash, flashAmb, rain;
  uniform vec2 flashPos;
  uniform float flashSize;
  varying vec3 vDir;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 6; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
    return v;
  }
  void main() {
    vec3 d = normalize(vDir);
    float h = dot(d, up);
    if (h <= 0.0) discard;                                   // 地平線下是地面
    vec2 pl = vec2(dot(d, east), dot(d, north)) / max(h, 0.04); // 雲底平面上的位置
    vec2 uv = pl * 0.55 + vec2(time * 0.010, time * 0.004);  // 風往東吹
    float n = fbm(uv);
    float n2 = fbm(uv * 2.7 + 5.0 + time * 0.006);
    float v = n * 0.8 + n2 * 0.3;
    float cov = cover + rain * 0.16;
    float dens = smoothstep(1.02 - cov, 1.22 - cov, v);      // cover 越大雲越多
    dens *= smoothstep(0.03, 0.14, h);                        // 低空的雲取樣太擠會出現條紋，交給霧氣
    float thick = smoothstep(0.55, 0.95, v);                  // 厚的雲（雲底暗）
    // 夜：暗灰，低處被都市光害照成暗橘；白天：淡灰白，厚的地方是深灰的烏雲（下雨時更暗）
    vec3 nightCol = vec3(0.05, 0.048, 0.056) + vec3(0.07, 0.04, 0.015) * (1.0 - h) * (1.0 - 0.5 * thick);
    vec3 dayCol = mix(vec3(0.74, 0.76, 0.8), vec3(0.24, 0.26, 0.3), thick) * (1.0 - 0.35 * rain);
    vec3 col = mix(nightCol, dayCol, day);
    // 閃電照亮雲：雲裡的光往外散（指數衰減，不是高斯圓），亮度跟著雲的紋路——
    // 雲緣、薄的地方透光最亮，厚的雲心偏暗，雲的縫隙幾乎不亮；細的紋路（n3）讓光看起來是一團一團的
    vec2 fd = (pl - flashPos) / flashSize;
    float dist = length(fd);
    float n3 = fbm(uv * 6.0 + 31.0);
    float tex = (0.25 + 0.75 * dens) * (0.55 + 0.9 * (1.0 - thick)) * (0.6 + 0.8 * n3);
    float near = exp(-dist * 2.2) * tex;
    float wide = exp(-dist * 0.55) * (0.3 + 0.7 * dens);
    float glow = flash * (near * 1.25 + wide * 0.25) + flashAmb * (0.35 + 0.65 * dens);
    col += vec3(0.74, 0.78, 1.0) * glow;
    // 霧氣：越接近地平線越濃，下雨時更濃（雨幕）
    float haze = exp(-h * mix(5.0, 2.6, rain));
    vec3 hazeCol = mix(vec3(0.07, 0.065, 0.07), vec3(0.62, 0.66, 0.7), day) * (1.0 - 0.25 * rain);
    // 閃電也照亮那個方向的雨幕和霧
    vec2 flashDir = normalize(flashPos + 1e-4);
    float sameSide = max(0.0, dot(normalize(pl + 1e-4), flashDir));
    hazeCol += vec3(0.6, 0.63, 0.78) * (flashAmb * 1.2 + flash * 0.35 * sameSide * sameSide);
    float a = max(dens * 0.97, haze * (0.8 + 0.15 * rain));
    col = mix(col, hazeCol, haze * (1.0 - dens * 0.5));
    gl_FragColor = vec4(col, a);
  }
`;

// 雷電帶子：每個點往螢幕上的法線推開（寬度是像素），轉折處用斜接，所以整條是一片連續的帶子，
// 加法混色也不會在接點疊出一顆顆亮點
const boltVertex = /* glsl */ `
  attribute vec3 prevPos, nextPos;
  attribute float side, width, bright, along;
  uniform vec2 resolution;
  uniform float widthPx;
  varying float vSide, vBright, vAlong, vHalf;
  vec2 screen(vec4 c) { return c.xy / c.w * resolution * 0.5; }
  void main() {
    mat4 mvp = projectionMatrix * modelViewMatrix;
    vec4 c = mvp * vec4(position, 1.0);
    vec4 p = mvp * vec4(prevPos, 1.0);
    vec4 n = mvp * vec4(nextPos, 1.0);
    vec2 sc = screen(c);
    vec2 a = sc - screen(p), b = screen(n) - sc;
    float la = length(a), lb = length(b);
    a = la > 1e-4 ? a / la : (lb > 1e-4 ? b / lb : vec2(1.0, 0.0));
    b = lb > 1e-4 ? b / lb : a;
    vec2 tang = normalize(a + b + 1e-5);
    vec2 miter = vec2(-tang.y, tang.x);
    float k = 1.0 / max(0.35, dot(miter, vec2(-a.y, a.x)));  // 斜接長度（太尖的角限制住）
    float half_ = 0.5 * widthPx * width;
    c.xy += miter * side * half_ * k / (resolution * 0.5) * c.w;
    vSide = side; vBright = bright; vAlong = along; vHalf = half_;
    gl_Position = c;
  }
`;
const boltFragment = /* glsl */ `
  uniform float intensity, branchAmp, grow;
  uniform vec3 color;
  varying float vSide, vBright, vAlong, vHalf;
  void main() {
    if (vAlong > grow) discard;                     // 先導（從雲往下長）
    float px = abs(vSide) * vHalf;                  // 離中線幾像素
    float core = exp(-px * px / 1.1);               // 白熱的芯，約 2 像素
    float glow = exp(-px / max(1.0, vHalf * 0.32)); // 藍紫色的光暈
    float b = vBright < 0.99 ? vBright * branchAmp : vBright;   // 分岔只在第一下亮
    float tip = smoothstep(0.0, 0.04, grow - vAlong);           // 正在長的尖端淡一點
    vec3 col = vec3(1.0) * core * 1.4 + color * glow * 0.55;
    gl_FragColor = vec4(col * b * intensity * (0.4 + 0.6 * tip), 1.0);
  }
`;

const rainVertex = /* glsl */ `
  attribute vec4 seed;            // x, z（水平位置 −1…1）、y 相位、長度變化
  attribute float end;            // 0 = 雨滴下端、1 = 上端
  uniform float time, fall, len, wind;
  varying float vEnd, vFade;
  void main() {
    // 鏡頭附近的圓柱（單位：群組的 scale），雨滴從上往下落、到底再回到頂端
    float H = 8.0;
    vec3 p = vec3(seed.x * 6.0, 0.0, seed.z * 6.0);
    float y = mod(seed.y * H - time * fall * (0.8 + 0.4 * seed.w), H) - H * 0.5;
    p.y = y;
    p.x += y * wind;                                    // 被風吹斜
    vec3 dir = normalize(vec3(-wind, -1.0, 0.0));       // 落下的方向
    p -= dir * len * (0.7 + 0.6 * seed.w) * end;        // 上端在後面
    // 離鏡頭太近（近裁切面內）或太遠的淡掉
    float r = length(p);
    vFade = smoothstep(1.3, 2.0, r) * (1.0 - smoothstep(5.0, 7.0, r));
    vEnd = end;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;
const rainFragment = /* glsl */ `
  uniform float amount, day, flash;
  varying float vEnd, vFade;
  void main() {
    vec3 col = mix(vec3(0.32, 0.34, 0.4), vec3(0.78, 0.8, 0.86), day) + vec3(0.8, 0.85, 1.0) * flash;
    float a = vFade * (1.0 - vEnd * 0.9) * amount * (0.13 + 0.22 * flash);
    gl_FragColor = vec4(col, a);
  }
`;

function rnd(a, b) { return a + Math.random() * (b - a); }

export class Storm {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    // three.js 先比較群組的 renderOrder：星座線的群組是 1，雲的群組要比它大，雲才會蓋住星座線
    this.group.renderOrder = 20;
    this.uniforms = {
      up: { value: new THREE.Vector3(0, 1, 0) }, east: { value: new THREE.Vector3(1, 0, 0) }, north: { value: new THREE.Vector3(0, 0, -1) },
      time: { value: 0 }, cover: { value: 0.72 }, day: { value: 0 }, flash: { value: 0 }, flashAmb: { value: 0 },
      flashPos: { value: new THREE.Vector2() }, flashSize: { value: 1 }, rain: { value: 0 },
    };
    this.clouds = new THREE.Mesh(
      new THREE.SphereGeometry(1, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: cloudFragment,
        side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false,
      }),
    );
    this.clouds.renderOrder = 20; // 星星、月亮、太陽之後：雲會遮住它們
    this.clouds.frustumCulled = false;
    this.group.add(this.clouds);

    this.bolt = this.makeBoltMesh();
    this.group.add(this.bolt);
    this.rainMesh = this.makeRain();
    this.group.add(this.rainMesh);

    this.next = 2;
    this.event = null;
    this.last = 0;
    this.rain = 0;          // 目前的雨量 0–1
    this.rainTarget = 0;
    this.rainStartAt = null; // 第一次落雷後幾秒開始下
    this.onThunder = null;   // (距離 km, 'cg' | 'ic', 延遲秒) => void
    this._v = new THREE.Vector3();
  }

  makeBoltMesh() {
    const n = MAX_BOLT_PTS;
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'prevPos', 'nextPos']) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
    for (const name of ['side', 'width', 'bright', 'along']) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * 2), 1));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(n * 6), 1));
    g.setDrawRange(0, 0);
    this.boltUniforms = {
      resolution: { value: new THREE.Vector2(1, 1) }, widthPx: { value: 16 }, intensity: { value: 0 },
      branchAmp: { value: 1 }, grow: { value: 1 }, color: { value: new THREE.Color(0.55, 0.62, 1.0) },
    };
    const m = new THREE.ShaderMaterial({
      vertexShader: boltVertex, fragmentShader: boltFragment, uniforms: this.boltUniforms,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 21;
    mesh.frustumCulled = false;
    mesh.visible = false;
    return mesh;
  }

  makeRain() {
    const n = RAIN_DROPS;
    const g = new THREE.BufferGeometry();
    const seed = new Float32Array(n * 2 * 4), end = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      // 圓柱內均勻分布
      const r = Math.sqrt(Math.random()), a = Math.random() * Math.PI * 2;
      const s = [Math.cos(a) * r, Math.random(), Math.sin(a) * r, Math.random()];
      for (const k of [0, 1]) { seed.set(s, (i * 2 + k) * 4); end[i * 2 + k] = k; }
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    g.setAttribute('end', new THREE.BufferAttribute(end, 1));
    this.rainUniforms = {
      time: { value: 0 }, fall: { value: 9 }, len: { value: 0.26 }, wind: { value: 0.18 },
      amount: { value: 0 }, day: this.uniforms.day, flash: { value: 0 },
    };
    const mesh = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      vertexShader: rainVertex, fragmentShader: rainFragment, uniforms: this.rainUniforms,
      transparent: true, depthTest: false, depthWrite: false,
    }));
    mesh.renderOrder = 22;
    mesh.frustumCulled = false;
    mesh.visible = false;
    return mesh;
  }

  // 本地方位角（從北往東）、仰角（度）→ 世界方向
  dir(az, el, out) {
    const u = this.uniforms;
    const ce = Math.cos(el * DEG);
    return out.copy(u.north.value).multiplyScalar(ce * Math.cos(az * DEG))
      .addScaledVector(u.east.value, ce * Math.sin(az * DEG))
      .addScaledVector(u.up.value, Math.sin(el * DEG));
  }

  // 碎形路徑（中點位移，每層位移減半多一點），回傳 [az, el] 陣列。
  // 方位角的位移用 cos(仰角) 修正（高仰角時 1° 方位角在畫面上很短）
  zigzag(a, b, amp, levels) {
    let pts = [a, b];
    for (let k = 0; k < levels; k++) {
      const next = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const [a1, e1] = pts[i], [a2, e2] = pts[i + 1];
        const em = (e1 + e2) / 2;
        const ca = 1 / Math.max(0.25, Math.cos(em * DEG));
        // 主要往橫向偏（閃電的轉折），仰角也稍微抖，偶爾往回勾一點
        next.push(pts[i], [(a1 + a2) / 2 + (Math.random() - 0.5) * amp * ca, em + (Math.random() - 0.5) * amp * 0.35]);
      }
      next.push(pts[pts.length - 1]);
      pts = next;
      amp *= 0.52;
    }
    return pts;
  }

  // 落雷：主幹從雲底 (az, el) 往下劈到地平線，分岔往下、往旁邊散開，有的分岔再分一次
  groundStroke(az, el) {
    const span = el + 1;
    const main = this.zigzag([az, el], [az + (Math.random() - 0.5) * span * 0.5, -0.6], span * 0.22, 7);
    const strokes = [{ pts: main, w0: 1, w1: 0.75, b: 1, a0: 0, a1: 1 }];
    const nb = 3 + Math.floor(Math.random() * 5);
    for (let i = 0; i < nb; i++) {
      const j = Math.floor(main.length * rnd(0.05, 0.6));
      const [ba, be] = main[j];
      const sideDir = Math.random() < 0.5 ? -1 : 1;
      const len = (be + 0.6) * rnd(0.2, 0.55);
      const end = [ba + sideDir * len * rnd(0.3, 0.9) / Math.max(0.3, Math.cos(be * DEG)), be - len];
      const pts = this.zigzag([ba, be], end, len * 0.3, 5);
      const a0 = j / main.length;
      strokes.push({ pts, w0: 0.55, w1: 0.15, b: rnd(0.35, 0.7), a0, a1: a0 + 0.45 * len / span });
      if (Math.random() < 0.5) {
        const k = Math.floor(pts.length * rnd(0.2, 0.6));
        const [ca, ce] = pts[k];
        const l2 = len * rnd(0.2, 0.45);
        strokes.push({ pts: this.zigzag([ca, ce], [ca - sideDir * l2 * 0.6, ce - l2], l2 * 0.35, 4), w0: 0.3, w1: 0.1, b: rnd(0.2, 0.45), a0: a0 + 0.2, a1: a0 + 0.4 });
      }
    }
    return strokes;
  }

  // 雲間閃電：沿著雲底橫向爬、一路分枝（從地面看像蜘蛛網）
  cloudStroke(az, el) {
    const strokes = [];
    const len = rnd(25, 70);
    const dirSign = Math.random() < 0.5 ? -1 : 1;
    const ca = 1 / Math.max(0.3, Math.cos(el * DEG));
    const main = this.zigzag([az, el], [az + dirSign * len * ca, el + rnd(-6, 6)], 6, 6);
    strokes.push({ pts: main, w0: 0.7, w1: 0.35, b: 0.85, a0: 0, a1: 1 });
    const nb = 2 + Math.floor(Math.random() * 4);
    for (let i = 0; i < nb; i++) {
      const j = Math.floor(main.length * rnd(0.1, 0.8));
      const [ba, be] = main[j];
      const l = len * rnd(0.15, 0.4);
      strokes.push({ pts: this.zigzag([ba, be], [ba + dirSign * l * ca * rnd(0.3, 1), be + rnd(-1, 1) * l * 0.4], 4, 5), w0: 0.4, w1: 0.12, b: rnd(0.3, 0.6), a0: j / main.length, a1: j / main.length + 0.4 });
    }
    return strokes;
  }

  setStrokes(strokes) {
    const g = this.bolt.geometry;
    const pos = g.attributes.position.array, prev = g.attributes.prevPos.array, next = g.attributes.nextPos.array;
    const side = g.attributes.side.array, width = g.attributes.width.array, bright = g.attributes.bright.array, along = g.attributes.along.array;
    const idx = g.index.array;
    let v = 0, ii = 0;
    const tmp = [];
    for (const s of strokes) {
      const n = s.pts.length;
      if (v + n > MAX_BOLT_PTS) break;
      tmp.length = 0;
      for (const [az, el] of s.pts) { this.dir(az, el, this._v); tmp.push(this._v.x, this._v.y, this._v.z); }
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const p = Math.max(0, i - 1), q = Math.min(n - 1, i + 1);
        for (const k of [0, 1]) {
          const o = (v + i) * 2 + k;
          pos.set(tmp.slice(i * 3, i * 3 + 3), o * 3);
          prev.set(tmp.slice(p * 3, p * 3 + 3), o * 3);
          next.set(tmp.slice(q * 3, q * 3 + 3), o * 3);
          side[o] = k ? 1 : -1;
          width[o] = s.w0 + (s.w1 - s.w0) * t;
          bright[o] = s.b === 1 ? 1 : Math.min(0.98, s.b * (1 - 0.5 * t));
          along[o] = s.a0 + (s.a1 - s.a0) * t;
        }
        if (i < n - 1) {
          const a = (v + i) * 2;
          idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], ii);
          ii += 6;
        }
      }
      v += n;
    }
    for (const name of ['position', 'prevPos', 'nextPos', 'side', 'width', 'bright', 'along']) g.attributes[name].needsUpdate = true;
    g.index.needsUpdate = true;
    g.setDrawRange(0, ii);
  }

  // lookAz：鏡頭朝向的方位角；七成的閃電出現在視線前方 ±50°，不然常常打在背後看不到
  newEvent(now, lookAz = 0) {
    const az = Math.random() < 0.7 ? lookAz + (Math.random() - 0.5) * 100 : Math.random() * 360;
    const distKm = 0.6 + Math.pow(Math.random(), 1.4) * 8.5;
    const el = Math.min(70, Math.atan(CLOUD_BASE_KM / distKm) / DEG);
    const ground = Math.random() < 0.6;
    // 閃電在雲底平面上的位置（shader 的 pl）；近的閃電照亮的範圍在畫面上比較大
    const t = Math.tan((90 - el) * DEG);
    this.uniforms.flashPos.value.set(Math.sin(az * DEG) * t, Math.cos(az * DEG) * t);
    this.uniforms.flashSize.value = 0.6 + t * 0.35;
    // 回擊：落雷 2–5 下（間隔 40–150 ms），雲間閃電 1–3 下比較長
    const pulses = [];
    let ti = ground ? 0.05 : 0;
    const n = ground ? 2 + Math.floor(Math.random() * 4) : 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      pulses.push({ t: ti, amp: i === 0 ? 1 : rnd(0.45, 0.95), tau: ground ? rnd(0.04, 0.08) : rnd(0.08, 0.16) });
      ti += ground ? rnd(0.04, 0.15) : rnd(0.1, 0.3);
    }
    this.setStrokes(ground ? this.groundStroke(az, el) : this.cloudStroke(az, Math.max(8, el)));
    const near = Math.min(1, 2.5 / distKm);
    this.event = { t0: now, pulses, ground, end: ti + 0.6, near };
    this.onThunder?.(distKm, ground ? 'cg' : 'ic', distKm / SOUND_KMS, Math.sin((az - lookAz) * DEG));
    if (ground && this.rainStartAt === null) this.rainStartAt = now + rnd(3, 7);
  }

  // 每幀呼叫。on：開著而且是地球仰望；sunEl：太陽仰角（度）；up/east/north：觀測點的方向（世界座標）
  update({ on, camera, up, east, north, sunEl, width, height }) {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - (this.last || now));
    this.last = now;
    this.group.visible = on;
    if (!on) {
      // 關掉時雨停、下次打開重新開始「先閃電、後下雨」
      this.rain = this.rainTarget = 0;
      this.rainStartAt = null;
      return;
    }
    const u = this.uniforms;
    u.up.value.copy(up); u.east.value.copy(east); u.north.value.copy(north);
    u.time.value = now % 20000; // 避免 shader 的浮點精度不夠
    u.day.value = THREE.MathUtils.smoothstep(sunEl, -8, 8);
    const R = camera.far * 0.45;
    this.group.position.copy(camera.position);
    this.clouds.scale.setScalar(R);
    this.bolt.scale.setScalar(R);
    this.boltUniforms.resolution.value.set(width, height);
    // 雷電寬度依畫面大小（fov 越小、放大越多越粗），限制在合理範圍
    this.boltUniforms.widthPx.value = THREE.MathUtils.clamp(16 * 70 / camera.fov, 10, 60) * (height / 900);

    this.next -= dt;
    if (this.next <= 0) {
      this.next = 1.5 + -Math.log(1 - Math.random()) * 4;
      const f = camera.getWorldDirection(this._v);
      this.newEvent(now, Math.atan2(f.dot(east), f.dot(north)) / DEG);
    }
    let f = 0, first = 0;
    const e = this.event;
    if (e) {
      const t = now - e.t0;
      for (const [i, p] of e.pulses.entries()) {
        if (t < p.t) continue;
        const k = p.amp * Math.exp(-(t - p.t) / p.tau);
        f += k;
        if (i === 0) first = k;
      }
      // 通道的餘光：最後一下之後還微微亮一下
      const lastT = e.pulses[e.pulses.length - 1].t;
      if (t > lastT) f += 0.06 * Math.exp(-(t - lastT) / 0.25);
      if (t > e.end) this.event = null;
    }
    const dayDim = 1 - 0.7 * u.day.value; // 白天閃電沒那麼顯眼
    const near = e ? 0.6 + 0.6 * e.near : 1;
    u.flash.value = f * 1.1 * dayDim * near;
    u.flashAmb.value = f * 0.22 * dayDim * near;
    // 雷電：先導 40 ms 從雲裡往下長，接著整棵亮；之後的回擊只剩主幹
    const bu = this.boltUniforms;
    this.bolt.visible = Boolean(e) && (f > 0.02 || (e.ground && now - e.t0 < e.pulses[0].t));
    if (e) {
      const t = now - e.t0;
      bu.grow.value = e.ground ? Math.min(1.05, 0.15 + Math.max(0, t) / 0.05) : Math.min(1.05, t / 0.12);
      bu.intensity.value = Math.min(1.4, (e.ground && t < e.pulses[0].t ? 0.35 : f) * (0.7 + 0.5 * dayDim));
      bu.branchAmp.value = e.ground && t < e.pulses[0].t ? 1 : Math.min(1, first / Math.max(f, 1e-3) + 0.15);
    }

    // 雨：第一次落雷後幾秒開始，慢慢變大，之後大小緩慢起伏
    if (this.rainStartAt !== null && now > this.rainStartAt) {
      this.rainTarget = 0.65 + 0.35 * Math.sin(now * 0.05) * Math.sin(now * 0.017 + 1);
    }
    this.rain += (this.rainTarget - this.rain) * Math.min(1, dt / 12);
    u.rain.value = this.rain;
    const ru = this.rainUniforms;
    this.rainMesh.visible = this.rain > 0.01;
    ru.time.value = now % 1000;
    ru.amount.value = Math.min(1, this.rain * 1.3);
    ru.flash.value = Math.min(1, f);
    // 雨絲在鏡頭附近（近裁切面外）；鏡頭的 up 是觀測點的天頂
    this.rainMesh.quaternion.setFromUnitVectors(Y_AXIS, up);
    this.rainMesh.scale.setScalar(camera.near * 2.2);
    this.rainMesh.position.set(0, 0, 0);
  }
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);
