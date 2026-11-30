// 烏雲閃電（地球仰望）：會飄動的雲層、地平線附近的霧氣、雲裡的閃電和劈下來的雷電。
// - 雲：跟著鏡頭的半球（BackSide），shader 把視線投影到「雲底平面」（離地 1 單位高的水平面）取 fbm 雜訊，
//   所以頭頂的雲大、往地平線越擠越小，像真的雲層。厚的地方雲底比較暗（積雨雲），夜晚雲底被都市光害照成暗橘灰。
// - 霧氣：越接近地平線越濃，遮住低空的星星。
// - 閃電：每幾秒一次，連閃 2–4 下（真實的閃電通常有好幾次回擊）。閃的時候照亮附近的雲，也讓整片雲稍微亮一下；
//   六成的閃電會畫出往下劈到地平線、帶分岔的雷電（Line2，加法混色）。
// 顏色是直接寫的 sRGB 值，和 app.js 的 skyDome 一樣。
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const DEG = Math.PI / 180;

const cloudFragment = /* glsl */ `
  uniform vec3 up, east, north;
  uniform float time, cover, day, flash, flashAmb;
  uniform vec2 flashPos;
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
    float dens = smoothstep(1.02 - cover, 1.22 - cover, v);  // cover 越大雲越多
    dens *= smoothstep(0.03, 0.14, h);                        // 低空的雲取樣太擠會出現條紋，交給霧氣
    float thick = smoothstep(0.55, 0.95, v);                  // 厚的雲（雲底暗）
    // 夜：暗灰，低處被都市光害照成暗橘；白天：淡灰白，厚的地方是深灰的烏雲
    vec3 nightCol = vec3(0.05, 0.048, 0.056) + vec3(0.07, 0.04, 0.015) * (1.0 - h) * (1.0 - 0.5 * thick);
    vec3 dayCol = mix(vec3(0.74, 0.76, 0.8), vec3(0.24, 0.26, 0.3), thick);
    vec3 col = mix(nightCol, dayCol, day);
    // 閃電：照亮閃電附近的雲（薄的地方透光比較亮），整片雲也稍微亮一下
    vec2 fd = pl - flashPos;
    float glow = flash * exp(-dot(fd, fd) * 2.5) * (0.45 + 0.4 * (1.0 - thick)) * (0.3 + 0.7 * dens) + flashAmb;
    col += vec3(0.78, 0.8, 1.0) * glow;
    // 霧氣：越接近地平線越濃
    float haze = exp(-h * 5.0);
    vec3 hazeCol = mix(vec3(0.07, 0.065, 0.07), vec3(0.62, 0.66, 0.7), day) + vec3(0.6, 0.62, 0.75) * flashAmb;
    float a = max(dens * 0.97, haze * 0.8);
    col = mix(col, hazeCol, haze * (1.0 - dens * 0.5));
    gl_FragColor = vec4(col, a);
  }
`;

export class Storm {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    // three.js 先比較群組的 renderOrder：星座線的群組是 1，雲的群組要比它大，雲才會蓋住星座線
    this.group.renderOrder = 20;
    this.uniforms = {
      up: { value: new THREE.Vector3(0, 1, 0) }, east: { value: new THREE.Vector3(1, 0, 0) }, north: { value: new THREE.Vector3(0, 0, -1) },
      time: { value: 0 }, cover: { value: 0.72 }, day: { value: 0 }, flash: { value: 0 }, flashAmb: { value: 0 },
      flashPos: { value: new THREE.Vector2() },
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

    // 雷電：主幹＋分岔，每條兩層（外面的藍色光暈、中間白色的芯）
    this.bolts = [];
    for (let i = 0; i < 3; i++) {
      const glow = new LineMaterial({ color: 0x9fb4ff, linewidth: 6, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
      const core = new LineMaterial({ color: 0xffffff, linewidth: 1.8, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
      const lines = [glow, core].map((m) => {
        const l = new Line2(new LineGeometry(), m);
        l.renderOrder = 21;
        l.frustumCulled = false;
        l.visible = false;
        this.group.add(l);
        return l;
      });
      this.bolts.push({ lines, weight: i === 0 ? 1 : 0.55 });
    }
    this.next = 2;
    this.event = null;
    this.last = 0;
    this._v = new THREE.Vector3();
  }

  // 本地方位角（從北往東）、仰角（度）→ 世界方向
  dir(az, el, out) {
    const u = this.uniforms;
    const ce = Math.cos(el * DEG);
    return out.copy(u.north.value).multiplyScalar(ce * Math.cos(az * DEG))
      .addScaledVector(u.east.value, ce * Math.sin(az * DEG))
      .addScaledVector(u.up.value, Math.sin(el * DEG));
  }

  // 雷電路徑：從雲底 (az0, el0) 往下劈到地平線，左右鋸齒（中點位移），回傳 [az, el] 陣列
  boltPath(az0, el0, el1, spread) {
    let pts = [[az0, el0], [az0 + (Math.random() - 0.5) * spread, el1]];
    let amp = spread * 0.5;
    for (let k = 0; k < 6; k++) {
      const next = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const [a1, e1] = pts[i], [a2, e2] = pts[i + 1];
        next.push(pts[i], [(a1 + a2) / 2 + (Math.random() - 0.5) * amp, (e1 + e2) / 2]);
      }
      next.push(pts[pts.length - 1]);
      pts = next;
      amp *= 0.55;
    }
    return pts;
  }

  setBolt(b, path, R) {
    const arr = [];
    for (const [az, el] of path) {
      this.dir(az, el, this._v).multiplyScalar(R);
      arr.push(this._v.x, this._v.y, this._v.z);
    }
    for (const l of b.lines) {
      l.geometry.dispose();
      l.geometry = new LineGeometry();
      l.geometry.setPositions(arr);
      l.computeLineDistances();
    }
  }

  // lookAz：鏡頭朝向的方位角；七成的閃電出現在視線前方 ±50°，不然常常打在背後看不到
  newEvent(now, lookAz = 0) {
    const az = Math.random() < 0.7 ? lookAz + (Math.random() - 0.5) * 100 : Math.random() * 360;
    const el = 15 + Math.random() * 30;
    // 閃電在雲底平面上的位置（shader 的 pl）
    const t = Math.tan((90 - el) * DEG);
    this.uniforms.flashPos.value.set(Math.sin(az * DEG) * t, Math.cos(az * DEG) * t);
    // 連閃 2–4 下
    const pulses = [];
    let ti = 0;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) { pulses.push({ t: ti, amp: i === 0 ? 1 : 0.5 + Math.random() * 0.6 }); ti += 0.06 + Math.random() * 0.18; }
    const ground = Math.random() < 0.6;
    if (ground) {
      const main = this.boltPath(az, el - 2, -0.5, 8 + Math.random() * 10);
      this.setBolt(this.bolts[0], main, 1);
      for (let i = 1; i < 3; i++) {
        // 分岔：從主幹中段分出去，短一點、往旁邊偏
        const j = Math.floor(main.length * (0.15 + Math.random() * 0.5));
        const [ba, be] = main[j];
        this.setBolt(this.bolts[i], this.boltPath(ba, be, be - (be + 0.5) * (0.3 + Math.random() * 0.4), 10 + Math.random() * 8), 1);
      }
    }
    this.event = { t0: now, pulses, ground, end: ti + 0.4 };
  }

  // 每幀呼叫。on：開著而且是地球仰望；sunEl：太陽仰角（度）；up/east/north：觀測點的方向（世界座標）
  update({ on, camera, up, east, north, sunEl, width, height }) {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - (this.last || now));
    this.last = now;
    this.group.visible = on;
    if (!on) return;
    const u = this.uniforms;
    u.up.value.copy(up); u.east.value.copy(east); u.north.value.copy(north);
    u.time.value = now % 20000; // 避免 shader 的浮點精度不夠
    u.day.value = THREE.MathUtils.smoothstep(sunEl, -8, 8);
    const R = camera.far * 0.45;
    this.group.position.copy(camera.position);
    this.clouds.scale.setScalar(R);
    for (const b of this.bolts) for (const l of b.lines) { l.scale.setScalar(R); l.material.resolution.set(width, height); }

    this.next -= dt;
    if (this.next <= 0) {
      this.next = 1.5 + -Math.log(1 - Math.random()) * 3.5;
      const f = camera.getWorldDirection(this._v);
      this.newEvent(now, Math.atan2(f.dot(east), f.dot(north)) / DEG);
    }
    let f = 0;
    const e = this.event;
    if (e) {
      const t = now - e.t0;
      for (const p of e.pulses) if (t >= p.t) f += p.amp * Math.exp(-(t - p.t) / 0.07);
      if (t > e.end) this.event = null;
    }
    const dayDim = 1 - 0.7 * u.day.value; // 白天閃電沒那麼顯眼
    u.flash.value = f * 1.2 * dayDim;
    u.flashAmb.value = f * 0.3 * dayDim;
    this.bolts.forEach((b, i) => {
      const show = Boolean(e?.ground) && f > 0.03;
      for (const [k, l] of b.lines.entries()) {
        l.visible = show;
        l.material.opacity = Math.min(1, f) * b.weight * (k === 0 ? 0.55 : 1);
      }
    });
  }
}
