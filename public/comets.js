// 彗星：軌道計算（純數學，可用 node 驗證）＋畫面效果 CometVisual（彗核、彗髮、兩條會流動的彗尾）。
// 軌道根數是近似值（J2000 黃道，取自 JPL 小天體資料庫的公開數值，四捨五入），只用二體克卜勒運動、不算行星攝動，
// 所以位置是「大致在那個方向」，不能拿來找真的彗星。
// - 離子尾（藍）：被太陽風吹成直直一條，永遠背向太陽。
// - 塵埃尾（金黃）：比較寬、往軌道後方彎。
// 彗尾長度依離太陽的距離（活動度 cometActivity），離太陽 4–5 AU 以外幾乎沒有尾巴；長度有放大，是示意。
import * as THREE from 'three';

const DEG = Math.PI / 180;
const DAY = 864e5;
const K = 0.01720209895; // 高斯引力常數（AU^1.5／天），平均運動 n = K / a^1.5（弧度／天）

// q 近日距（AU）、e 離心率、i 傾角、node 升交點黃經、peri 近日點幅角（度）、T 過近日點（UTC）
export const COMETS = [
  { id: 'halley', name: '哈雷彗星', en: '1P/Halley', q: 0.5871, e: 0.96714, i: 162.26, node: 58.42, peri: 111.33, T: Date.UTC(1986, 1, 9, 11),
    text: '最有名的週期彗星，約 76 年回來一次，上次 1986 年，下次 2061 年。現在在海王星軌道附近，正往回走。',
    nameEn: "Halley's Comet", textEn: 'The most famous periodic comet, returning about every 76 years: last in 1986, next in 2061. It is now near the orbit of Neptune, on its way back.' },
  { id: 'encke', name: '恩克彗星', en: '2P/Encke', q: 0.3360, e: 0.8483, i: 11.78, node: 334.57, peri: 186.54, T: Date.UTC(2023, 9, 22, 12),
    text: '週期最短的彗星之一，約 3.3 年繞太陽一圈，近日點在水星軌道內。11 月的金牛座流星雨就是它留下的碎屑。',
    nameEn: 'Comet Encke', textEn: "One of the shortest-period comets, orbiting the Sun every 3.3 years with perihelion inside Mercury's orbit. November's Taurid meteors are its debris." },
  { id: 'halebopp', name: '海爾－波普彗星', en: 'C/1995 O1 Hale-Bopp', q: 0.9141, e: 0.99509, i: 89.43, node: 282.47, peri: 130.59, T: Date.UTC(1997, 3, 1, 3),
    text: '1997 年的「世紀大彗星」，肉眼可見長達 18 個月，週期約 2500 年。現在已經在比冥王星還遠的地方。',
    nameEn: 'Comet Hale-Bopp', textEn: 'The "Great Comet" of 1997, visible to the naked eye for 18 months, with a period of about 2,500 years. It is now farther out than Pluto.' },
];

function kepler(e, M) {
  let E = e > 0.8 ? (M < 0 ? -Math.PI : Math.PI) : M;
  for (let k = 0; k < 60; k++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return E;
}

function toEcliptic(c, E) {
  const a = c.q / (1 - c.e);
  const xp = a * (Math.cos(E) - c.e);
  const yp = a * Math.sqrt(1 - c.e * c.e) * Math.sin(E);
  const w = c.peri * DEG, O = c.node * DEG, I = c.i * DEG;
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), cI = Math.cos(I), sI = Math.sin(I);
  return {
    x: (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
    y: (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
    z: (sw * sI) * xp + (cw * sI) * yp,
  };
}

// 日心黃道位置（AU），格式同 planets.js 的 planetPosition
export function cometPosition(c, ms) {
  const a = c.q / (1 - c.e);
  let M = (K / a ** 1.5) * ((ms - c.T) / DAY);
  M = ((M % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI; // −π～π
  return toEcliptic(c, kepler(c.e, M));
}

// 整條軌道 n 個點；偏近點角在近日點附近取密一點（離心率大，近日點那一段彎得很急）
export function cometOrbit(c, n) {
  return Array.from({ length: n }, (_, k) => {
    const u = (k / n) * 2 - 1;
    return toEcliptic(c, Math.sign(u) * Math.PI * u * u);
  });
}

export const periodYears = (c) => (c.q / (1 - c.e)) ** 1.5;

// 活動度 0–1：離太陽越近越活躍（大約 5 AU 以外沒有尾巴）
export function cometActivity(rAu) {
  return Math.min(1, Math.max(0, 1.5 / rAu - 0.3));
}
// 彗尾長度（AU，示意）
export const tailLengthAu = (act) => 0.9 * act;

// ---------- 畫面效果 ----------
// 粒子都在 GPU 上動：每顆有固定的亂數 seed，位置 = 彗核 + 沿尾巴方向 t × 長度 + 側向散開，t 隨時間循環，
// 看起來像物質一直從彗核流出去。點的大小是螢幕像素（不隨距離縮放），所以地球畫面的星空球、太陽系場景都能用。
const tailVertex = /* glsl */ `
  attribute vec4 seed;
  uniform vec3 head, axis, pa, pb, bend;
  uniform float len, width, time, speed, size, intensity, px;
  varying float vA;
  void main() {
    float t = fract(seed.x + time * speed);
    float s = pow(t, 1.25);
    vec2 g = vec2(seed.y + seed.w - 1.0, seed.z + fract(seed.w * 7.31) - 1.0); // 約略常態分布的側向偏移
    vec3 p = head + axis * len * s + (pa * g.x + pb * g.y) * len * width * (0.06 + s) + bend * len * s * s;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = size * px * (1.15 - 0.6 * s) * (0.6 + 0.8 * fract(seed.w * 3.7));
    vA = intensity * (1.0 - s) * (1.0 - s) * smoothstep(0.0, 0.04, t);
  }
`;
const tailFragment = /* glsl */ `
  uniform vec3 color;
  varying float vA;
  void main() {
    vec2 d = gl_PointCoord * 2.0 - 1.0;
    float a = vA * exp(-dot(d, d) * 3.0);
    gl_FragColor = vec4(color * a, 1.0);
  }
`;
const headVertex = /* glsl */ `
  uniform float size, px;
  void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * px; }
`;
const headFragment = /* glsl */ `
  uniform float intensity, glowAmt;
  void main() {
    vec2 d = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(d, d);
    float core = exp(-r2 * 60.0);
    float coma = exp(-r2 * 6.0) * glowAmt;          // 彗髮：帶點綠（雙碳分子的螢光）
    vec3 col = vec3(1.0) * core + vec3(0.55, 1.0, 0.8) * coma * 0.8;
    gl_FragColor = vec4(col * intensity, 1.0);
  }
`;

function tailPoints(n, color, opts) {
  const seed = new Float32Array(n * 4);
  for (let k = 0; k < seed.length; k++) seed[k] = Math.random();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); // 沒用到，three.js 要有
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const m = new THREE.ShaderMaterial({
    vertexShader: tailVertex, fragmentShader: tailFragment,
    uniforms: {
      head: { value: new THREE.Vector3() }, axis: { value: new THREE.Vector3(1, 0, 0) },
      pa: { value: new THREE.Vector3() }, pb: { value: new THREE.Vector3() }, bend: { value: new THREE.Vector3() },
      len: { value: 0 }, width: { value: opts.width }, time: { value: 0 }, speed: { value: opts.speed },
      size: { value: opts.size }, intensity: { value: 0 }, px: { value: 1 }, color: { value: new THREE.Color(color) },
    },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  return p;
}

export class CometVisual {
  constructor() {
    this.group = new THREE.Group();
    this.ion = tailPoints(1400, 0x6fb6ff, { width: 0.05, speed: 0.55, size: 3.2 });
    this.dust = tailPoints(2200, 0xffd9a0, { width: 0.16, speed: 0.22, size: 3.6 });
    const hg = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    this.head = new THREE.Points(hg, new THREE.ShaderMaterial({
      vertexShader: headVertex, fragmentShader: headFragment,
      uniforms: { size: { value: 22 }, px: { value: 1 }, intensity: { value: 1 }, glowAmt: { value: 1 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.head.frustumCulled = false;
    this.group.add(this.dust, this.ion, this.head);
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
  }

  // head：彗核位置；ionEnd：離子尾末端（背向太陽）；dustEnd：塵埃尾末端（往軌道後方偏）；都在同一個座標系。
  // act：活動度 0–1；bright：整體亮度 0–1；headPx：彗核光點的像素大小
  update({ head, ionEnd, dustEnd, act, bright = 1, headPx = 20, time = performance.now() / 1000 }) {
    const px = Math.min(window.devicePixelRatio || 1, 2);
    this.head.geometry.attributes.position.setXYZ(0, head.x, head.y, head.z);
    this.head.geometry.attributes.position.needsUpdate = true;
    const hu = this.head.material.uniforms;
    hu.px.value = px;
    hu.size.value = headPx * (0.6 + 0.6 * act);
    hu.intensity.value = bright;
    hu.glowAmt.value = act < 0.05 ? 0.7 : 0.25 + act; // 太遠沒活動時：暗暗的一小團光點，標出位置
    const ionLen = this._a.copy(ionEnd).sub(head).length();
    const ionAxis = this._a.divideScalar(ionLen || 1);
    this.setTail(this.ion, head, ionAxis, ionLen, null, act, bright, px, time);
    const dustLen = this._b.copy(dustEnd).sub(head).length();
    const dustAxis = this._b.divideScalar(dustLen || 1);
    // 塵埃尾往離子尾的反方向（軌道後方）多彎一點
    const bend = new THREE.Vector3().copy(dustAxis).sub(ionAxis).multiplyScalar(0.6);
    this.setTail(this.dust, head, dustAxis, dustLen, bend, act, bright, px, time);
    const showTail = act > 0.01 && ionLen > 0;
    this.ion.visible = this.dust.visible = showTail;
  }

  setTail(points, head, axis, len, bend, act, bright, px, time) {
    const u = points.material.uniforms;
    u.head.value.copy(head);
    u.axis.value.copy(axis);
    // 和尾巴垂直的兩個方向（側向散開用）
    const ref = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    u.pa.value.crossVectors(axis, ref).normalize();
    u.pb.value.crossVectors(axis, u.pa.value).normalize();
    if (bend) u.bend.value.copy(bend); else u.bend.value.set(0, 0, 0);
    u.len.value = len;
    u.time.value = time;
    u.px.value = px;
    u.intensity.value = bright * Math.min(1, act * 1.6) * (points === this.ion ? 0.55 : 0.4);
  }

  dispose() {
    for (const o of [this.ion, this.dust, this.head]) { o.geometry.dispose(); o.material.dispose(); }
  }
}
