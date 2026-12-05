// 地球仰望的天氣效果（音控「白雲」「霧氣」「彩虹」，或左側按鈕）：三個跟著鏡頭的半球（BackSide），各自一個開關。
// - 白雲：晴天的積雲。和 storm.js 一樣把視線投影到「雲底平面」取 fbm 雜訊（頭頂的雲大、往地平線越擠越小），
//   雲頂白、雲底淡灰，靠近太陽的雲緣透光（銀邊），太陽低時染成橘紅，夜晚是暗灰的雲影（遮住星星）。慢慢往東飄。
// - 霧氣：越接近地平線越濃、地平線下整片白茫茫，連頭頂也有一層薄霧；白天淡灰白、黃昏偏暖、夜晚暗灰。蓋在衛星、星星上面。
// - 彩虹：畫在真實位置——以「反日點」（太陽的正對面）為中心、半徑 42° 的圓弧：主虹 40.6°（紫，內側）–42.4°（紅，外側），
//   副虹 50.4°（紅，內側）–53.4°（紫，外側），不常見：每次打開彩虹約 1/4 的機會出現（rollSecondary()），主虹內側的天空比較亮、主副虹之間的「亞歷山大暗帶」比較暗。
//   所以太陽越低彩虹越高越大；太陽高於 42° 時彩虹在地平線下、晚上沒有太陽，都看不到（app.js 的 rainbowNote() 說明）。
// 顏色是直接寫的 sRGB 值，和 app.js 的 skyDome 一樣。
import * as THREE from 'three';

const DEG = Math.PI / 180;
const FADE_PER_S = 0.7; // 開關時淡入淡出的速度（每秒）

const dirVertex = `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const NOISE = /* glsl */ `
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
`;

const cloudFragment = /* glsl */ `
  uniform vec3 up, east, north, sunDir;
  uniform float time, amount, day, dusk;
  varying vec3 vDir;
  ${NOISE}
  void main() {
    vec3 d = normalize(vDir);
    float h = dot(d, up);
    if (h <= 0.0) discard;
    vec2 pl = vec2(dot(d, east), dot(d, north)) / max(h, 0.05);
    vec2 uv = pl * 1.3 + vec2(time * 0.02, time * 0.008);
    // 積雲：低頻決定一朵一朵的位置，高頻做蓬鬆的邊
    float big = fbm(uv * 0.8);
    float v = big * 0.75 + fbm(uv * 2.4 + 7.0) * 0.35;
    float dens = smoothstep(0.55, 0.74, v);
    dens *= smoothstep(0.02, 0.12, h);                     // 貼近地平線的擠成條紋，淡掉
    float core = smoothstep(0.66, 0.95, v);                // 雲心厚、雲底暗
    // 從下面看：邊緣亮、中心偏灰；往太陽方向的雲透光（銀邊）
    float toSun = max(0.0, dot(d, sunDir));
    float silver = pow(toSun, 10.0) * (1.0 - core) * 1.4;
    vec3 dayCol = mix(vec3(0.97, 0.98, 1.0), vec3(0.66, 0.69, 0.74), core * 0.85) + vec3(1.0, 0.97, 0.9) * silver;
    // 黃昏：雲被照成橘紅（太陽那側更紅），雲底偏紫灰
    vec3 duskCol = mix(vec3(1.0, 0.62, 0.42), vec3(0.45, 0.36, 0.42), core) * (0.75 + 0.5 * pow(toSun, 2.0));
    vec3 nightCol = vec3(0.06, 0.06, 0.07) + vec3(0.05, 0.035, 0.02) * (1.0 - h);
    vec3 col = mix(nightCol, mix(dayCol, duskCol, dusk), day);
    gl_FragColor = vec4(col, dens * amount * 0.96);
  }
`;

const fogFragment = /* glsl */ `
  uniform vec3 up, sunDir;
  uniform float amount, day, dusk;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = dot(d, up);
    // 地平線下（地面方向）整片霧；往上越來越淡，頭頂還有一層薄霧
    float a = h <= 0.0 ? 0.95 : 0.3 + 0.65 * exp(-h * 4.0);
    float toSun = max(0.0, dot(d, sunDir));
    vec3 dayCol = vec3(0.8, 0.82, 0.84) + vec3(0.2, 0.18, 0.12) * pow(toSun, 6.0);   // 太陽那邊的霧比較亮
    vec3 duskCol = vec3(0.78, 0.62, 0.55) + vec3(0.25, 0.12, 0.0) * pow(toSun, 3.0);
    vec3 nightCol = vec3(0.07, 0.07, 0.08) + vec3(0.04, 0.03, 0.015) * exp(-max(h, 0.0) * 6.0); // 低處被燈光照得微亮
    vec3 col = mix(nightCol, mix(dayCol, duskCol, dusk), day);
    gl_FragColor = vec4(col, a * amount);
  }
`;

const SECONDARY_CHANCE = 0.25; // 打開彩虹時出現副虹的機率
const rainbowFragment = /* glsl */ `
  uniform vec3 up, sunDir;
  uniform float amount, second;
  varying vec3 vDir;
  // x：0 = 紫、1 = 紅
  vec3 spectrum(float x) {
    vec3 c = clamp(abs(fract((1.0 - x) * 0.78 + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    return c * c * (3.0 - 2.0 * c);
  }
  void main() {
    vec3 d = normalize(vDir);
    float h = dot(d, up);
    if (h <= 0.0) discard;                                    // 地平線下的弧看不到
    float th = acos(clamp(dot(d, -sunDir), -1.0, 1.0)) * ${(1 / DEG).toFixed(6)}; // 離反日點幾度
    float p1 = (th - 40.6) / 1.8;                             // 主虹：0 紫（內）→ 1 紅（外）
    float w1 = smoothstep(-0.25, 0.1, p1) * (1.0 - smoothstep(0.9, 1.25, p1));
    float p2 = (53.4 - th) / 3.0;                             // 副虹：反過來，紅在內
    float w2 = smoothstep(-0.2, 0.1, p2) * (1.0 - smoothstep(0.9, 1.2, p2));
    vec3 col = spectrum(clamp(p1, 0.0, 1.0)) * w1 * 0.36 + spectrum(clamp(p2, 0.0, 1.0)) * w2 * 0.09 * second;
    col += vec3(0.07) * (1.0 - smoothstep(30.0, 40.6, th)) * smoothstep(0.0, 25.0, th); // 主虹內側較亮
    col *= smoothstep(0.0, 0.06, h);                          // 和地平線接觸的地方淡一點
    gl_FragColor = vec4(col * amount, 1.0);
  }
`;

function dome(frag, uniforms, order, blending = THREE.NormalBlending) {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 32),
    new THREE.ShaderMaterial({
      uniforms, vertexShader: dirVertex, fragmentShader: frag,
      side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false, blending,
    }),
  );
  m.renderOrder = order;
  m.frustumCulled = false;
  m.visible = false;
  return m;
}

export class SkyFx {
  constructor() {
    this.group = new THREE.Group();
    // three.js 先比群組的 renderOrder：星座線 1、極光 15、烏雲閃電 20。彩虹和白雲在烏雲下面，霧在最上面
    this.group.renderOrder = 19;
    const common = {
      up: { value: new THREE.Vector3(0, 1, 0) }, east: { value: new THREE.Vector3(1, 0, 0) },
      north: { value: new THREE.Vector3(0, 0, -1) }, sunDir: { value: new THREE.Vector3(1, 0, 0) },
      day: { value: 1 }, dusk: { value: 0 }, time: { value: 0 },
    };
    this.u = {
      clouds: { ...common, amount: { value: 0 } },
      fog: { ...common, amount: { value: 0 } },
      rainbow: { ...common, amount: { value: 0 }, second: { value: 0 } },
    };
    this.rainbow = dome(rainbowFragment, this.u.rainbow, 18, THREE.AdditiveBlending);
    this.clouds = dome(cloudFragment, this.u.clouds, 19);
    this.fog = dome(fogFragment, this.u.fog, 23);
    this.group.add(this.rainbow, this.clouds, this.fog);
    this.on = { clouds: false, fog: false, rainbow: false };
    this.last = 0;
    this.wasRainbow = false;
  }

  // 副虹：真的雨後彩虹大多只看得到主虹，副虹要陽光強、雨幕夠大才明顯。所以每次打開彩虹抽一次：
  // 約 1/4 的機會看得到（亮度也不一定），其他時候沒有副虹
  rollSecondary() {
    this.u.rainbow.second.value = Math.random() < SECONDARY_CHANCE ? 0.55 + 0.45 * Math.random() : 0;
  }

  // 彩虹現在看不看得到：太陽在地平線上、仰角低於 42°（主虹頂端在地平線上）
  static rainbowVisible(sunEl) { return sunEl > 0 && sunEl < 42; }

  // 每幀呼叫。sky：是不是地球仰望；sunDir：太陽方向（世界座標）；sunEl：太陽仰角（度）
  update({ sky, camera, up, east, north, sunDir, sunEl }) {
    const now = performance.now() / 1000;
    const dt = Math.min(1, now - (this.last || now)); // 淡入淡出用真實經過的時間（幀率低的電腦也一樣快）
    this.last = now;
    const day = THREE.MathUtils.smoothstep(sunEl, -8, 4);
    const dusk = 1 - THREE.MathUtils.smoothstep(sunEl, 2, 14);
    const R = camera.far * 0.44;
    this.group.position.copy(camera.position);
    if (this.on.rainbow && !this.wasRainbow) this.rollSecondary();
    this.wasRainbow = this.on.rainbow;
    let any = false;
    for (const k of ['clouds', 'fog', 'rainbow']) {
      const u = this.u[k];
      // 彩虹的亮度：太陽越低越亮（太陽高時雨滴反射的光線角度大，彩虹貼著地平線、偏淡）
      const target = this.on[k] && sky ? (k === 'rainbow' ? THREE.MathUtils.smoothstep(sunEl, -0.5, 2) * (1 - THREE.MathUtils.smoothstep(sunEl, 36, 42)) : 1) : 0;
      const a = u.amount.value;
      u.amount.value = a + Math.sign(target - a) * Math.min(Math.abs(target - a), FADE_PER_S * dt);
      const mesh = this[k];
      mesh.visible = sky && u.amount.value > 0.002;
      if (!mesh.visible) continue;
      any = true;
      mesh.scale.setScalar(k === 'rainbow' ? R * 0.98 : k === 'fog' ? R * 0.9 : R);
    }
    if (!any) return;
    const c = this.u.clouds; // up、east、north、sunDir、day、dusk、time 三個共用同一份物件
    c.up.value.copy(up); c.east.value.copy(east); c.north.value.copy(north); c.sunDir.value.copy(sunDir).normalize();
    c.day.value = day; c.dusk.value = dusk;
    c.time.value = now % 20000;
  }
}
