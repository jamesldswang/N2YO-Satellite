// 地磁（太空俯瞰）：地球磁場的磁力線、范艾倫輻射帶，以及極光（太空俯瞰的極光橢圓、台灣仰望的北方模擬極光）。
// - 磁場用「傾斜的偶極」近似：偶極軸穿過地磁北極（IGRF 2025 約北緯 80.8°、西經 72.7°）和地磁南極（對蹠點）。
//   磁力線在磁座標裡是 r = L cos²λ（L：赤道上離地心幾個地球半徑，λ：磁緯）。
//   太陽風把向陽面的磁場壓扁、背陽面拉成長長的磁尾（vertex shader 依太陽方向變形，示意）。
//   磁力線上的光點從南半球流向北半球（磁力線的方向：從地理南極附近出來、回到地理北極附近）。
// - 范艾倫輻射帶：內帶（L 1.3–2.3，質子為主）往西漂移，外帶（L 3.2–6，電子為主）往東漂移，粒子點是示意。
// - 極光橢圓：繞著地磁極、磁緯約 65°–75° 的一圈，夜側比較低緯、日側比較高緯；大小和亮度依 Kp 指數
//   （NOAA SWPC 即時估計值），Kp 越大越往低緯擴張。綠色（氧原子 557.7 nm，約 100–200 km）在下、紅色（630 nm，200 km 以上）在上，
//   高度放大約 2 倍才看得出簾幕。
// 場景座標和 app.js 相同：地球半徑 1，+X = 0°E、+Y = 北、−Z = 90°E（地球固定座標）。
import * as THREE from 'three';

const DEG = Math.PI / 180;
export const DIPOLE_NORTH = { lat: 80.8, lng: -72.7 }; // IGRF 2025 地磁北極（近似）

// 偶極的座標軸：P = 地磁北極方向，m1、m2 = 磁赤道面上互相垂直的兩個方向（m1 在本初子午線那側）
export function dipoleAxes(geoToVec) {
  const P = geoToVec(DIPOLE_NORTH.lat, DIPOLE_NORTH.lng, 0).normalize();
  const m1 = new THREE.Vector3(1, 0, 0).addScaledVector(P, -P.x).normalize();
  const m2 = new THREE.Vector3().crossVectors(P, m1);
  return { P, m1, m2 };
}

const AXIS_GLSL = /* glsl */ `
  uniform vec3 P, m1, m2, sunDir;
  uniform float time;
  // 磁座標（磁經 phi、磁緯 lam、半徑 r）→ 場景座標
  vec3 magToScene(float phi, float lam, float r) {
    return r * (cos(lam) * (cos(phi) * m1 + sin(phi) * m2) + sin(lam) * P);
  }
  // 太陽風造成的變形（示意）：向陽面壓扁、背陽面拉長成磁尾
  vec3 solarWind(vec3 p) {
    float r = length(p), d = dot(p, sunDir);
    if (d > 0.0) p -= sunDir * d * clamp((r - 2.0) / 12.0, 0.0, 0.45);
    else p += sunDir * d * clamp((r - 2.5) / 6.0, 0.0, 1.6);
    return p;
  }
`;

export class Geomag {
  constructor(axes) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.uniforms = {
      P: { value: axes.P }, m1: { value: axes.m1 }, m2: { value: axes.m2 },
      sunDir: { value: new THREE.Vector3(1, 0, 0) }, time: { value: 0 },
    };
    this.group.add(this.fieldLines(), this.belts());
  }

  fieldLines() {
    const Ls = [1.5, 2, 2.8, 3.8, 5, 6.8, 9, 12];
    const lons = 12, N = 120;
    const pos = [], aU = [], aL = [];
    for (const L of Ls) {
      const lam0 = Math.acos(Math.sqrt(1 / L)); // 磁力線碰到地面的磁緯
      for (let k = 0; k < lons; k++) {
        const phi = (k / lons) * 2 * Math.PI + (L * 0.37); // 每個 L 稍微錯開，不會疊成一片
        let prev = null;
        for (let i = 0; i <= N; i++) {
          const u = i / N, lam = -lam0 + 2 * lam0 * u; // u：0 = 南半球端、1 = 北半球端
          const r = L * Math.cos(lam) ** 2;
          const cur = [phi, lam, r, u];
          if (prev) for (const q of [prev, cur]) { pos.push(q[0], q[1], q[2]); aU.push(q[3]); aL.push(L); }
          prev = cur;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); // 存 (phi, lam, r)，shader 換成場景座標
    g.setAttribute('u', new THREE.Float32BufferAttribute(aU, 1));
    g.setAttribute('L', new THREE.Float32BufferAttribute(aL, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: AXIS_GLSL + /* glsl */ `
        attribute float u, L;
        varying float vU, vL, vR;
        void main() {
          vec3 p = solarWind(magToScene(position.x, position.y, position.z));
          vU = u; vL = L; vR = position.z;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float time;
        varying float vU, vL, vR;
        void main() {
          // 光點沿磁力線從南流向北；外圈的線比較長，流得比較快（看起來同步）
          float flow = pow(fract(vU * (3.0 + vL * 0.4) - time * 0.35), 10.0);
          vec3 col = mix(vec3(0.35, 0.85, 1.0), vec3(0.75, 0.5, 1.0), smoothstep(2.0, 9.0, vL));
          float a = (0.16 + 0.9 * flow) * smoothstep(1.0, 1.08, vR); // 貼近地面淡出
          gl_FragColor = vec4(col * a, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const lines = new THREE.LineSegments(g, m);
    lines.frustumCulled = false;
    return lines;
  }

  belts() {
    const n = 9000;
    const pos = new Float32Array(n * 3), drift = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const inner = i < n * 0.4;
      const L = inner ? 1.3 + Math.random() * 1.0 : 3.2 + Math.random() * 2.8;
      // 粒子集中在磁赤道附近（被磁場來回反射，越靠赤道越多）
      const g = (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
      const lam = g * Math.acos(Math.sqrt(1 / L)) * 0.75;
      pos.set([Math.random() * 2 * Math.PI, lam, L * Math.cos(lam) ** 2], i * 3);
      drift[i] = inner ? -(0.05 + Math.random() * 0.05) : 0.08 + Math.random() * 0.08; // 質子往西、電子往東
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('drift', new THREE.BufferAttribute(drift, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, px: { value: Math.min(window.devicePixelRatio || 1, 2) } },
      vertexShader: AXIS_GLSL + /* glsl */ `
        attribute float drift;
        uniform float px;
        varying float vInner;
        void main() {
          vec3 p = magToScene(position.x + time * drift, position.y, position.z);
          vInner = drift < 0.0 ? 1.0 : 0.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(40.0 / -mv.z, 1.0, 3.0) * px;
        }`,
      fragmentShader: /* glsl */ `
        varying float vInner;
        void main() {
          vec2 d = gl_PointCoord * 2.0 - 1.0;
          float a = exp(-dot(d, d) * 3.0) * 0.35;
          vec3 col = mix(vec3(0.45, 0.55, 1.0), vec3(1.0, 0.55, 0.3), vInner); // 外帶藍紫（電子）、內帶橘紅（質子）
          gl_FragColor = vec4(col * a, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    return pts;
  }

  update(on, sunDir) {
    this.group.visible = on;
    if (!on) return;
    this.uniforms.sunDir.value.copy(sunDir);
    this.uniforms.time.value = (performance.now() / 1000) % 10000;
  }
}

// ---------- 極光 ----------
// 極光橢圓（偶極磁緯）：中心 OVAL_LAT0 − OVAL_PER_KP × Kp，日側高 4°、夜側低 4°。
// Kp 3 時午夜約 63.7°（特羅姆瑟磁緯約 67.5°，抬頭看得到），Kp 9 時午夜約 54°。
export const OVAL_LAT0 = 72.5, OVAL_PER_KP = 1.6;
export function ovalMidnightLat(kp) { return OVAL_LAT0 - OVAL_PER_KP * kp - 4; }
// 地理經緯度 → 偶極磁緯（度）
export function magLatitude(lat, lng) {
  const r = Math.PI / 180, a = DIPOLE_NORTH.lat * r, b = DIPOLE_NORTH.lng * r;
  const s = Math.sin(lat * r) * Math.sin(a) + Math.cos(lat * r) * Math.cos(a) * Math.cos(lng * r - b);
  return Math.asin(Math.max(-1, Math.min(1, s))) / r;
}
const AURORA_GLSL = AXIS_GLSL + /* glsl */ `
  uniform float kp;
  const float OVAL_LAT0 = ${OVAL_LAT0.toFixed(2)}, OVAL_PER_KP = ${OVAL_PER_KP.toFixed(2)};
  // 極光橢圓的磁緯（度）：Kp 越大越往低緯；日側（MLT 12 時）高、夜側（0 時）低；加上慢慢扭動的波紋
  float ovalLat(float phi) {
    vec2 s = vec2(dot(sunDir, m1), dot(sunDir, m2));
    float noonPhi = atan(s.y, s.x);
    float lam0 = OVAL_LAT0 - OVAL_PER_KP * kp;
    return lam0 + 4.0 * cos(phi - noonPhi) + 1.1 * sin(phi * 5.0 + time * 0.25) + 0.5 * sin(phi * 13.0 - time * 0.6);
  }
`;
const AURORA_FRAG = /* glsl */ `
  uniform float time, kp;
  varying float vPhi, vV, vNight;
  float rays(float x) {
    return 0.55 + 0.45 * sin(x * 140.0 + 2.5 * sin(x * 9.0 + time * 0.8) + time * 0.9) * sin(x * 57.0 - time * 0.5);
  }
  void main() {
    float r = rays(vPhi);
    // 下面綠（557.7 nm）、上面紅（630 nm），底部邊緣比較銳利
    float green = exp(-pow((vV - 0.18) / 0.16, 2.0)) * smoothstep(0.0, 0.06, vV);
    float red = smoothstep(0.25, 0.7, vV) * (1.0 - vV) * 1.6;
    vec3 col = vec3(0.25, 1.0, 0.45) * green + vec3(0.95, 0.2, 0.35) * red * (0.45 + 0.08 * kp);
    float strength = (0.45 + 0.13 * kp) * vNight * r;
    gl_FragColor = vec4(col * strength, 1.0);
  }
`;

export class Aurora {
  constructor(axes) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.uniforms = {
      P: { value: axes.P }, m1: { value: axes.m1 }, m2: { value: axes.m2 },
      sunDir: { value: new THREE.Vector3(1, 0, 0) }, time: { value: 0 }, kp: { value: 3 },
    };
    for (const hemi of [1, -1]) this.group.add(this.curtain(hemi), this.band(hemi));
    // 仰望的極光（跟著鏡頭的半球）。兩部分：
    // 1. 真的極光：從觀測點沿視線往上走，穿過 90–500 km 的大氣層，每一步算那個點的磁緯、磁經，
    //    看它離極光橢圓（ovalLat，和太空俯瞰同一個）多遠，加上光的高度分布（下緣約 100 km 的粉紫、
    //    100–200 km 的綠、200 km 以上的紅），沿視線累加。所以在特羅姆瑟、費爾班克斯會看到頭頂的綠色光簾，
    //    橢圓在南方時就是南方天空的弧，越接近地平線路徑越長越亮，也和真的一樣。
    // 2. 台灣的模擬極光（strength）：真的橢圓太遠，另外畫北方低空的紅色漫射光＋三條彩色光簾（curtain()，綠→青→紫→粉紅，射線會斜會彎）
    this.skyUniforms = {
      up: { value: new THREE.Vector3(0, 1, 0) }, east: { value: new THREE.Vector3(1, 0, 0) }, north: { value: new THREE.Vector3(0, 0, -1) },
      time: { value: 0 }, strength: { value: 0 }, real: { value: 0 }, obs: { value: new THREE.Vector3(0, 1, 0) },
      P: this.uniforms.P, m1: this.uniforms.m1, m2: this.uniforms.m2, sunDir: this.uniforms.sunDir, kp: this.uniforms.kp,
    };
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: AURORA_GLSL + /* glsl */ `
        uniform vec3 up, east, north, obs;
        uniform float strength, real;
        varying vec3 vDir;
        float h1(float x) { return fract(sin(x * 127.1) * 43758.5453); }
        float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
        // 光簾沿著磁經的明暗：細的光柱（射線）＋慢慢移動的亮塊
        float rays(float phi) {
          float r = n1(phi * 900.0 + time * 0.6) * 0.6 + n1(phi * 2300.0 - time * 1.1) * 0.4;
          float blob = n1(phi * 70.0 - time * 0.12) * 0.7 + n1(phi * 23.0 + time * 0.05) * 0.5;
          return pow(r, 1.6) * (0.35 + blob);
        }
        vec3 realAurora(vec3 d) {
          float b = dot(obs, d);
          vec3 acc = vec3(0.0);
          float tPrev = -1.0;
          const int N = 28;
          for (int i = 0; i <= N; i++) {
            float x = float(i) / float(N);
            float alt = 88.0 + 420.0 * x * x;               // km，低的地方取樣密
            float r = 1.0 + alt / 6371.0;
            float t = -b + sqrt(max(0.0, b * b - 1.0 + r * r)); // 視線碰到這層的距離（地球半徑）
            if (tPrev < 0.0) { tPrev = t; continue; }
            float ds = t - tPrev;
            tPrev = t;
            vec3 n = normalize(obs + d * t);
            float sl = dot(n, P);
            float lam = asin(clamp(sl, -1.0, 1.0)) / ${DEG};
            float phi = atan(dot(n, m2), dot(n, m1));
            // 光簾的皺褶：沿磁經彎來彎去、慢慢移動
            float fold = 0.55 * sin(phi * 38.0 + time * 0.09 + 2.2 * sin(phi * 11.0 - time * 0.05))
                       + 0.25 * sin(phi * 140.0 - time * 0.3);
            float dl = abs(lam) - (ovalLat(phi) + fold);
            float w = 0.28 + 0.04 * kp;
            float arc = exp(-dl * dl / (w * w))                                   // 主要的光簾
                      + 0.55 * exp(-pow((dl - 1.6 - 0.15 * kp) / (w * 0.8), 2.0)) // 靠極區的第二道
                      + 0.12 * exp(-pow((dl + 1.2) / 1.6, 2.0));                  // 往赤道側的漫射光
            float night = smoothstep(0.12, -0.18, dot(n, sunDir));
            if (arc * night < 0.002) continue;
            float green = smoothstep(92.0, 104.0, alt) * exp(-max(0.0, alt - 108.0) / 42.0);
            float red = smoothstep(150.0, 260.0, alt) * exp(-max(0.0, alt - 260.0) / 160.0);
            float purple = exp(-pow((alt - 96.0) / 5.0, 2.0)) * (0.3 + 0.1 * kp);
            float ray = rays(phi + dl * 0.0004);
            vec3 c = vec3(0.22, 1.0, 0.42) * green + vec3(1.0, 0.18, 0.3) * red * 0.32 + vec3(0.85, 0.3, 0.9) * purple;
            acc += c * arc * night * (0.25 + 1.3 * ray) * ds;
          }
          return acc * 150.0;
        }
        float fbm1(float x) { return n1(x) * 0.6 + n1(x * 2.3 + 7.1) * 0.3 + n1(x * 5.1 + 3.3) * 0.1; }
        // 台灣的模擬極光：一條光簾。az = 方位（弧度，0 = 正北）、el = 仰角（弧度），k = 第幾條（0、1、2）。
        // 下緣是一條會彎、會慢慢游移的曲線，光往上淡出；射線沿著光簾往上但會斜、會彎（不是全部垂直）；
        // 顏色下緣綠、往上青、藍紫、粉紅（照片上常見的樣子），第三條偏粉紅。
        vec3 curtain(float az, float el, float k) {
          float base = 0.04 + 0.12 * k
                     + (0.07 + 0.04 * k) * sin(az * (1.5 + 0.6 * k) + time * (0.045 + 0.02 * k) + k * 2.1)
                     + 0.045 * sin(az * 4.3 - time * 0.11 + k * 5.0);
          float s = el - base;
          if (s < -0.04) return vec3(0.0);
          float len = 0.16 + 0.2 * fbm1(az * 1.7 + k * 9.0 + time * 0.03);
          float sp = max(s, 0.0);
          float body = smoothstep(-0.03, 0.01, s) * (exp(-sp / len) + 0.9 * exp(-sp / 0.025));
          float lean = 0.7 * sin(az * 2.0 + time * 0.07 + k) + 0.45 * sin(time * 0.13 + k * 3.0);
          float x = az + sp * lean + 0.06 * sin(sp * 7.0 + time * 0.35 + az * 3.0);
          float r = n1(x * 26.0 + time * 0.4 + k * 13.0) * 0.55 + n1(x * 75.0 - time * 0.7 + k * 7.0) * 0.3 + n1(x * 180.0 + time) * 0.15;
          float ray = 0.45 + 0.95 * pow(r, 1.5);
          float patchy = 0.15 + 0.85 * smoothstep(0.3, 0.75, fbm1(az * 2.2 - time * 0.06 + k * 4.0));
          float c0 = (k - 1.0) * 0.55 + 0.25 * sin(time * 0.02 + k * 1.7);
          float span = exp(-pow((az - c0) / (0.8 + 0.25 * k), 2.0));
          float y = clamp(sp / (len * 2.0), 0.0, 1.0);
          vec3 c = mix(vec3(0.12, 1.0, 0.42), vec3(0.08, 0.78, 0.95), smoothstep(0.0, 0.35, y));
          c = mix(c, vec3(0.42, 0.28, 1.0), smoothstep(0.3, 0.7, y));
          c = mix(c, vec3(1.0, 0.22, 0.55), smoothstep(0.55, 1.0, y));
          c = mix(c, mix(vec3(1.0, 0.3, 0.55), vec3(0.75, 0.25, 0.95), y), step(1.5, k) * 0.7);
          return c * body * ray * patchy * span;
        }
        void main() {
          vec3 d = normalize(vDir);
          float h = dot(d, up);
          if (h <= 0.0) discard;
          vec3 col = vec3(0.0);
          if (strength > 0.0) {
            float az = atan(dot(d, east), dot(d, north)); // 0 = 正北
            float el = asin(clamp(h, 0.0, 1.0));
            // 低空的紅色漫射光（高空 630 nm，低緯磁暴時最常見）＋三條彩色光簾（模擬）
            float glow = exp(-h * 5.0) * exp(-pow(az / 0.9, 2.0));
            col += vec3(0.9, 0.12, 0.32) * glow * 0.45;
            for (int i = 0; i < 3; i++) col += curtain(az, el, float(i)) * 0.85;
            col *= strength;
          }
          if (real > 0.0) col += realAurora(d) * real * (0.9 + 0.08 * kp);
          gl_FragColor = vec4(col, 1.0);
        }`,
      side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    }));
    this.sky.renderOrder = 15; // 星星之後、烏雲（20）之前：雲會擋住極光
    this.sky.frustumCulled = false;
    this.sky.visible = false;
    this.skyGroup = new THREE.Group();
    this.skyGroup.renderOrder = 15;
    this.skyGroup.add(this.sky);
  }

  // 垂直的光簾（地面上 100 km 到約 500 km，高度放大約 2 倍）
  curtain(hemi) {
    const N = 360;
    const phi = [], v = [], idx = [];
    for (let i = 0; i <= N; i++) {
      for (const k of [0, 1]) { phi.push((i / N) * 2 * Math.PI); v.push(k); }
      if (i < N) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Array(phi.length * 3).fill(0), 3));
    g.setAttribute('phi', new THREE.Float32BufferAttribute(phi, 1));
    g.setAttribute('v', new THREE.Float32BufferAttribute(v, 1));
    g.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, hemi: { value: hemi } },
      vertexShader: AURORA_GLSL + /* glsl */ `
        attribute float phi, v;
        uniform float hemi;
        varying float vPhi, vV, vNight;
        void main() {
          float lam = ovalLat(phi) * ${DEG};
          vec3 p = magToScene(phi, hemi * lam, 1.0157 + v * 0.063);
          vPhi = phi; vV = v;
          vNight = smoothstep(0.2, -0.25, dot(normalize(p), sunDir)); // 白天看不到
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: AURORA_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  // 從上往下看的光帶（垂直的光簾從太空看只是一條細線，所以另外畫一圈水平的光帶）
  band(hemi) {
    const N = 360, W = 6;
    const phi = [], v = [], idx = [];
    for (let i = 0; i <= N; i++) {
      for (let k = 0; k <= W; k++) { phi.push((i / N) * 2 * Math.PI); v.push(k / W); }
      if (i < N) for (let k = 0; k < W; k++) {
        const a = i * (W + 1) + k, b = a + W + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Array(phi.length * 3).fill(0), 3));
    g.setAttribute('phi', new THREE.Float32BufferAttribute(phi, 1));
    g.setAttribute('v', new THREE.Float32BufferAttribute(v, 1));
    g.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, hemi: { value: hemi } },
      vertexShader: AURORA_GLSL + /* glsl */ `
        attribute float phi, v;
        uniform float hemi;
        varying float vPhi, vV, vNight;
        void main() {
          float w = 2.5 + 0.6 * kp; // 光帶寬度（度）
          float lam = (ovalLat(phi) + (v - 0.5) * w) * ${DEG};
          vec3 p = magToScene(phi, hemi * lam, 1.018);
          vPhi = phi; vV = v;
          vNight = smoothstep(0.2, -0.25, dot(normalize(p), sunDir));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float time, kp;
        varying float vPhi, vV, vNight;
        void main() {
          float across = exp(-pow((vV - 0.5) / 0.22, 2.0));
          float r = 0.6 + 0.4 * sin(vPhi * 90.0 + time * 0.7) * sin(vPhi * 23.0 - time * 0.3);
          gl_FragColor = vec4(vec3(0.25, 1.0, 0.5) * across * r * vNight * (0.25 + 0.07 * kp), 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  // space：太空俯瞰顯示極光橢圓；sky：台灣模擬極光的強度（0 = 不顯示）；real：真的極光橢圓的亮度（仰望時 1 − 天空亮度）
  update({ on, space, sunDir, kp, sky = 0, real = 0, camera, up, east, north }) {
    const t = (performance.now() / 1000) % 10000;
    this.group.visible = on && space;
    this.uniforms.sunDir.value.copy(sunDir);
    this.uniforms.time.value = t;
    this.uniforms.kp.value = kp;
    this.sky.visible = on && (sky > 0 || real > 0);
    if (this.sky.visible) {
      const u = this.skyUniforms;
      u.up.value.copy(up); u.east.value.copy(east); u.north.value.copy(north);
      u.obs.value.copy(up);
      u.time.value = t;
      u.strength.value = sky;
      u.real.value = real;
      this.skyGroup.position.copy(camera.position);
      this.sky.scale.setScalar(camera.far * 0.42);
    }
  }
}
