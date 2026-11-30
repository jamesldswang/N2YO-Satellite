// 太陽系天體的共用資料：真實半徑、貼圖、自轉方向（IAU WGCCRE 2015 的北極赤經赤緯 α0、δ0 和本初子午線角 W）。
// 太陽系示意（solar-system.js）和仰望（sky-view.js）共用。
// 貼圖：Solar System Scope（CC BY 4.0，以 NASA 資料製作）縮成 4096×2048（天王星、海王星原檔只有 2048）；
// 冥王星：NASA／JHUAPL／SwRI New Horizons 全球彩色地圖（公有領域）。地球用地球畫面的 Blue Marble。
import * as THREE from 'three';
import { moonAxes } from './lunar-math.js';

const DEG = Math.PI / 180;
const OBLIQUITY = 84381.448 / 3600 * DEG;
export const AU_KM = 149597870.7;

// id 和 planets.js 的 PLANETS 一致；rot：[α0, α0 每世紀, δ0, δ0 每世紀, W0, W 每天]（度）
export const BODIES = {
  sun: { name: '太陽', en: 'Sun', km: 695700, tex: 'sun_4096.jpg', rot: [286.13, 0, 63.87, 0, 84.176, 14.1844] },
  mercury: { name: '水星', en: 'Mercury', km: 2439.7, tex: 'mercury_4096.jpg', rot: [281.0103, -0.0328, 61.4155, -0.0049, 329.5988, 6.1385108] },
  venus: { name: '金星', en: 'Venus', km: 6051.8, tex: 'venus_4096.jpg', rot: [272.76, 0, 67.16, 0, 160.20, -1.4813688] },
  earth: { name: '地球', en: 'Earth', km: 6371, tex: null, rot: [0, -0.641, 90, -0.557, 190.147, 360.9856235] },
  moon: { name: '月球', en: 'Moon', km: 1737.4, tex: 'moon_4096.jpg' },
  mars: { name: '火星', en: 'Mars', km: 3389.5, tex: 'mars_4096.jpg', rot: [317.269202, -0.10927547, 54.432516, -0.05827105, 176.049863, 350.891982443297] },
  jupiter: { name: '木星', en: 'Jupiter', km: 69911, tex: 'jupiter_4096.jpg', rot: [268.056595, -0.006499, 64.495303, 0.002413, 284.95, 870.536] },
  saturn: { name: '土星', en: 'Saturn', km: 58232, tex: 'saturn_4096.jpg', rot: [40.589, -0.036, 83.537, -0.004, 38.90, 810.7939024], ring: [1.239, 2.27] },
  uranus: { name: '天王星', en: 'Uranus', km: 25362, tex: 'uranus_2048.jpg', rot: [257.311, 0, -15.175, 0, 203.81, -501.1600928] },
  neptune: { name: '海王星', en: 'Neptune', km: 24622, tex: 'neptune_2048.jpg', rot: [299.36, 0, 43.46, 0, 249.978, 541.1397757] },
  pluto: { name: '冥王星', en: 'Pluto', km: 1188.3, tex: 'pluto_4096.jpg', rot: [132.993, 0, -6.163, 0, 302.695, 56.3625225] },
};

// 赤道（ICRF）→ J2000 黃道
function eqToEcl([x, y, z]) {
  const c = Math.cos(OBLIQUITY), s = Math.sin(OBLIQUITY);
  return [x, c * y + s * z, -s * y + c * z];
}

// 天體本體座標軸在 J2000 黃道座標的單位向量（同 lunar-math.js 的 moonAxes）：
//   x = 經度 0°、y = 東經 90°、z = 北極
export function bodyAxes(id, ms) {
  if (id === 'moon') return moonAxes(ms);
  const [a0, ra, d0, rd, w0, wr] = BODIES[id].rot;
  const d = (ms + 69184) / 864e5 + 2440587.5 - 2451545;
  const T = d / 36525;
  const a = (a0 + ra * T) * DEG, de = (d0 + rd * T) * DEG, W = ((w0 + wr * d) % 360) * DEG;
  const P = [Math.cos(de) * Math.cos(a), Math.cos(de) * Math.sin(a), Math.sin(de)];
  const Q = [-Math.sin(a), Math.cos(a), 0]; // 天體赤道和地球赤道的升交點
  const B = [P[1] * Q[2] - P[2] * Q[1], P[2] * Q[0] - P[0] * Q[2], P[0] * Q[1] - P[1] * Q[0]];
  const cW = Math.cos(W), sW = Math.sin(W);
  return {
    x: eqToEcl(Q.map((q, i) => cW * q + sW * B[i])),
    y: eqToEcl(Q.map((q, i) => -sW * q + cW * B[i])),
    z: eqToEcl(P),
  };
}

// 黃道座標（陣列或 {x,y,z}）→ 場景座標（黃道 x → +X、黃道北 → +Y、黃道 y → −Z）
export function eclToScene(v, out = new THREE.Vector3()) {
  return Array.isArray(v) ? out.set(v[0], v[2], -v[1]) : out.set(v.x, v.z, -v.y);
}

// 把 three.js 的球（+X = 經度 0°、+Y = 北極、−Z = 東經 90°）轉到天體的真實方向
const _m = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
export function orientBody(obj, id, ms) {
  const ax = bodyAxes(id, ms);
  eclToScene(ax.x, _x); eclToScene(ax.y, _y); eclToScene(ax.z, _z);
  obj.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _z, _y.negate()));
}

const cache = new Map();
export function bodyTexture(id) {
  const file = BODIES[id]?.tex;
  if (!file) return null;
  if (!cache.has(id)) {
    const t = new THREE.TextureLoader().load(`textures/${file}`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    cache.set(id, t);
  }
  return cache.get(id);
}

let ringTex = null;
export function saturnRingTexture() {
  if (!ringTex) {
    ringTex = new THREE.TextureLoader().load('textures/saturn_ring.png');
    ringTex.colorSpace = THREE.SRGBColorSpace;
  }
  return ringTex;
}

// 土星環：RingGeometry 的 uv 改成「徑向」（u = 內圈 0 → 外圈 1），環的貼圖是橫的一條
export function makeSaturnRing(planetR, material) {
  const [i, o] = BODIES.saturn.ring;
  const g = new THREE.RingGeometry(planetR * i, planetR * o, 128, 1);
  const pos = g.attributes.position, uv = g.attributes.uv, v = new THREE.Vector3();
  for (let k = 0; k < pos.count; k++) {
    v.fromBufferAttribute(pos, k);
    uv.setXY(k, (v.length() / planetR - i) / (o - i), 0.5);
  }
  g.rotateX(-Math.PI / 2); // 環在本體的赤道面（XZ 平面）
  const mat = material ?? new THREE.MeshLambertMaterial({
    map: saturnRingTexture(), side: THREE.DoubleSide, transparent: true, depthWrite: false,
  });
  return new THREE.Mesh(g, mat);
}
