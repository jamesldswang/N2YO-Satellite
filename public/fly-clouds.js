// 飛回 My Home 途中穿過雲層的模擬（不是真實雲況）：一張蓋滿畫面的四邊形，shader 把視線投影到家上空好幾層水平的雲
// （12 km 的薄卷雲到 1.2 km 的積雲），從上往下一層一層疊；鏡頭往下飛時雲自然放大、從旁邊掠過，鏡頭低於那一層就不畫。
// 雲層中間（約 1.5–6 km）再加一陣白霧，出了雲底就看到地面。只在回家的飛行中畫，飛到或中斷後很快淡出。
// 顏色是直接寫的 sRGB 值；依家的太陽仰角變白（白天）、橘（晨昏）、暗灰藍（夜晚）。
import * as THREE from 'three';

const LAYERS = 8;
const SHOW_BELOW_KM = 120; // 比這高時還看不到雲（60 km 以下完全出現）
const FADE_OUT_S = 0.6;

const vertex = /* glsl */ `
  varying vec3 vRay;
  void main() {
    vRay = vec3((position.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (position.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0);
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;
const fragment = /* glsl */ `
  uniform mat3 toLocal;   // 鏡頭座標 → 家的東、北、上
  uniform vec3 camKm;     // 鏡頭在家的東、北、上（公里）
  uniform float amount, day, dusk, time;
  varying vec3 vRay;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
    return v;
  }
  void main() {
    vec3 d = normalize(toLocal * vRay);
    vec3 lit = mix(vec3(0.40, 0.44, 0.53), vec3(0.97, 0.98, 1.0), day);
    vec3 shade = mix(vec3(0.17, 0.20, 0.27), vec3(0.66, 0.70, 0.77), day);
    lit = mix(lit, vec3(1.0, 0.74, 0.52), dusk * 0.7);
    shade = mix(shade, vec3(0.50, 0.40, 0.45), dusk * 0.7);
    vec3 col = vec3(0.0);
    float a = 0.0;
    if (d.z < -0.02) {
      for (int i = 0; i < ${LAYERS}; i++) {
        float f = float(i) / ${(LAYERS - 1).toFixed(1)};
        float H = 1.2 + 10.8 * pow(1.0 - f, 2.0);        // 高的先畫，越低層越密
        float below = camKm.z - H;
        if (below <= 0.0) continue;                       // 已經穿過這一層
        vec2 p = camKm.xy + d.xy / -d.z * below;          // 這層雲上的位置（公里）
        float cell = mix(9.0, 2.6, f);                    // 卷雲大片、積雲一朵一朵
        vec2 q = p / cell + vec2(float(i) * 13.7 + time * 0.01, float(i) * 5.3);
        float n = fbm(q);
        float dens = smoothstep(mix(0.46, 0.50, f), mix(0.80, 0.66, f), n) * mix(0.35, 0.75, f);
        dens *= smoothstep(0.0, 0.5, below);              // 穿過的瞬間淡掉，不會突然消失
        vec3 c = mix(shade, lit, smoothstep(0.45, 0.8, fbm(q * 1.7 + 3.0) * 0.5 + n * 0.5 + 0.1));
        col += (1.0 - a) * dens * c;
        a += (1.0 - a) * dens;
      }
    }
    float far = 1.0 - smoothstep(60.0, ${SHOW_BELOW_KM.toFixed(1)}, camKm.z);
    a *= far;
    col *= far;
    // 在雲裡：一陣一陣的白霧（隨高度快速變化，有從雲裡鑽過的感覺）
    float z = camKm.z;
    float mist = smoothstep(1.3, 2.2, z) * (1.0 - smoothstep(4.0, 7.0, z));
    mist *= 0.62 + 0.38 * fbm(d.xy * 2.2 + vec2(z * 1.5, z * 0.9));
    vec3 fog = mix(shade, lit, 0.75);
    col = col * (1.0 - mist) + fog * mist;
    a = a * (1.0 - mist) + mist;
    gl_FragColor = vec4(col, a) * amount;                 // 預乘
  }
`;

export class FlyClouds {
  constructor() {
    this.amount = 0;
    this.last = 0;
    this.uniforms = {
      toLocal: { value: new THREE.Matrix3() }, camKm: { value: new THREE.Vector3() },
      amount: { value: 0 }, day: { value: 1 }, dusk: { value: 0 }, time: { value: 0 },
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 30;
    this.mesh.visible = false;
    this.up = new THREE.Vector3();
    this.east = new THREE.Vector3();
    this.north = new THREE.Vector3();
    this.rel = new THREE.Vector3();
    this.cam = new THREE.Matrix3();
  }

  // on = 正在飛回家；home = 家的場景座標；earthKm = 場景單位換公里
  update({ on, camera, home, sunDir, earthKm }) {
    const now = performance.now(), dt = Math.min(1, (now - this.last) / 1000);
    this.last = now;
    this.amount = on ? 1 : Math.max(0, this.amount - dt / FADE_OUT_S);
    this.mesh.visible = false;
    if (!this.amount || !home) return;
    const { up, east, north, rel } = this;
    up.copy(home).normalize();
    east.set(0, 1, 0).cross(up).normalize();
    north.crossVectors(up, east);
    rel.subVectors(camera.position, home).multiplyScalar(earthKm);
    const u = this.uniforms;
    u.camKm.value.set(rel.dot(east), rel.dot(north), (camera.position.length() - home.length()) * earthKm);
    if (u.camKm.value.z > SHOW_BELOW_KM || Math.hypot(u.camKm.value.x, u.camKm.value.y) > 400) return;
    this.mesh.visible = true;
    camera.updateMatrixWorld();
    this.cam.setFromMatrix4(camera.matrixWorld);
    u.toLocal.value.set(east.x, east.y, east.z, north.x, north.y, north.z, up.x, up.y, up.z).multiply(this.cam);
    const el = Math.asin(THREE.MathUtils.clamp(sunDir.dot(up), -1, 1)) * 180 / Math.PI;
    u.day.value = THREE.MathUtils.smoothstep(el, -8, 8);
    u.dusk.value = THREE.MathUtils.smoothstep(el, -8, 0) * (1 - THREE.MathUtils.smoothstep(el, 3, 14));
    u.time.value = (now / 1000) % 10000;
    u.amount.value = this.amount;
  }
}
