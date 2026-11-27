// FDE 全驅動飛行實驗室｜擬真畫面：天空、地面、樹與建物、停機坪、飛行器模型（會轉的螺旋槳、燈號、雲台）
// 全部用程式產生（幾何＋畫布貼圖），不需要外部模型檔或圖片；手機自動降低陰影與物件數量。
// 座標：模擬用 ENU（x 東、y 北、z 上），three.js 用 y 朝上 → three = (x, z, −y)。
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export const toThree = (p) => new THREE.Vector3(p[0], p[2], -p[1]);
export const quatToThree = (q) => new THREE.Quaternion(q[1], q[3], -q[2], q[0]);
const UP = new THREE.Vector3(0, 1, 0);

/** 低畫質判斷：觸控裝置或窄螢幕 */
export const lowQuality = () => matchMedia("(pointer: coarse)").matches || innerWidth < 760;

// ---------------- 程式產生的貼圖 ----------------
function canvasTexture(size, draw, repeat = 1) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  draw(c.getContext("2d"), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  return t;
}
/** 雜訊點：模擬草地、混凝土的顆粒 */
function speckle(ctx, size, base, colors, count) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[(Math.random() * colors.length) | 0];
    ctx.globalAlpha = 0.25 + Math.random() * 0.35;
    const r = Math.random() * 2.2 + 0.4;
    ctx.fillRect(Math.random() * size, Math.random() * size, r, r * (1 + Math.random() * 2));
  }
  ctx.globalAlpha = 1;
}
/** 水面波紋法線貼圖（程式產生的雜訊） */
const rippleTex = () => {
  const t = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = "rgb(128,128,255)"; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 1400; i++) {
      const x = Math.random() * s, y = Math.random() * s, w = 6 + Math.random() * 26;
      ctx.fillStyle = `rgba(${110 + Math.random() * 40},${110 + Math.random() * 40},255,0.35)`;
      ctx.fillRect(x, y, w, 1.5);
    }
  }, 40);
  t.colorSpace = THREE.NoColorSpace;
  return t;
};
const grassTex = () => canvasTexture(512, (ctx, s) => speckle(ctx, s, "#4f6b33", ["#5d7d3b", "#3f5a28", "#6f8c45", "#4a6230", "#7a9452"], 26000), 60);
const concreteTex = () => canvasTexture(256, (ctx, s) => speckle(ctx, s, "#8d9196", ["#9aa0a6", "#7c8186", "#a7acb1", "#6f7479"], 9000), 2);
const carbonTex = () => canvasTexture(64, (ctx, s) => {
  // 碳纖維編織紋
  ctx.fillStyle = "#16181b"; ctx.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 8) for (let x = 0; x < s; x += 8) {
    ctx.fillStyle = ((x + y) / 8) % 2 ? "#23262b" : "#1b1e22";
    ctx.fillRect(x, y, 8, 8);
  }
}, 4);
const helipadTex = () => canvasTexture(512, (ctx, s) => {
  speckle(ctx, s, "#5e6368", ["#6a7075", "#52575c", "#73797e"], 12000);
  ctx.strokeStyle = "#f2f2f2"; ctx.lineWidth = 14;
  ctx.beginPath(); ctx.arc(s / 2, s / 2, s * 0.4, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = "#f2f2f2"; ctx.font = `bold ${s * 0.42}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("H", s / 2, s / 2 + s * 0.02);
});
const windowsTex = () => canvasTexture(128, (ctx, s) => {
  ctx.fillStyle = "#6d747c"; ctx.fillRect(0, 0, s, s);
  for (let y = 6; y < s; y += 16) for (let x = 6; x < s; x += 14) {
    ctx.fillStyle = Math.random() < 0.25 ? "#d8e4ee" : "#3b4752";
    ctx.fillRect(x, y, 8, 10);
  }
});

// ---------------- 渲染器與環境 ----------------
export function setupRenderer(renderer, low) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = low ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
}

/** 建立世界；回傳 { sun, update(dronePosThree, dt) } */
export function buildWorld(scene, renderer, low) {
  // 環境反射（讓金屬、塑膠有光澤）
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  // 天空：上藍下淡的漸層球＋太陽
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x3d7fc4) }, horizon: { value: new THREE.Color(0xcfe2f0) }, sunDir: { value: new THREE.Vector3(0.45, 0.55, 0.3).normalize() } },
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; varying vec3 vDir;"
      + "void main(){ float h = clamp(vDir.y, 0.0, 1.0); vec3 c = mix(horizon, top, pow(h, 0.55));"
      + "float s = max(dot(normalize(vDir), sunDir), 0.0); c += vec3(1.0, 0.92, 0.75) * (pow(s, 600.0) * 2.5 + pow(s, 12.0) * 0.18);"
      + "if (vDir.y < 0.0) c = horizon * 0.92; gl_FragColor = vec4(c, 1.0); }",
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(450, 32, 16), skyMat));
  scene.fog = new THREE.Fog(0xcfe2f0, 60, 260);
  scene.background = new THREE.Color(0xcfe2f0);

  scene.add(new THREE.HemisphereLight(0xdfeeff, 0x4f5f38, 0.9));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  sun.position.set(18, 22, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(low ? 1024 : 2048, low ? 1024 : 2048);
  const sc = sun.shadow.camera;
  sc.left = -12; sc.right = 12; sc.top = 12; sc.bottom = -12; sc.near = 1; sc.far = 80;
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);

  // 地面：草地＋起降區混凝土＋停機坪
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ map: grassTex(), roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(24, 6), new THREE.MeshStandardMaterial({ map: concreteTex(), color: 0x9a9f94, roughness: 0.95 }));
  apron.material.map.repeat.set(6, 2);
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(6, 0.005, 0);
  apron.receiveShadow = true;
  scene.add(apron);
  const pad = new THREE.Mesh(new THREE.CircleGeometry(1.6, 48), new THREE.MeshStandardMaterial({ map: helipadTex(), roughness: 0.9 }));
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(0, 0.01, 0);
  pad.receiveShadow = true;
  scene.add(pad);
  // 地面標線：每 2 公尺一條，方便判斷距離
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf0c419 });
  for (let x = 2; x <= 18; x += 2) {
    const l = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 1.2), lineMat);
    l.rotation.x = -Math.PI / 2;
    l.position.set(x, 0.012, 4.5);
    scene.add(l);
  }

  // 湖面（北邊，模擬 y > 16 公尺）：淡藍、低粗糙度，會反射天空
  const LAKE_NEAR = -16, LAKE_FAR = -115;   // three 的 z 座標
  const water = new THREE.Mesh(new THREE.PlaneGeometry(500, LAKE_NEAR - LAKE_FAR + 20), new THREE.MeshStandardMaterial({ color: 0x3f6f88, roughness: 0.18, metalness: 0.1, normalMap: rippleTex(), normalScale: new THREE.Vector2(0.35, 0.35) }));
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, 0.02, (LAKE_NEAR + LAKE_FAR) / 2);
  water.receiveShadow = true;
  scene.add(water);
  // 岸邊亂石
  const rockCount = low ? 140 : 320;
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.5, 0), new THREE.MeshStandardMaterial({ color: 0x8c8a84, roughness: 0.95, flatShading: true }), rockCount);
  const rm = new THREE.Object3D();
  for (let i = 0; i < rockCount; i++) {
    const x = -120 + Math.random() * 240, z = LAKE_NEAR + 0.8 - Math.random() * 2.4;
    const s = 0.25 + Math.random() * 0.6;
    rm.position.set(x, 0.05 * s, z); rm.scale.set(s, s * 0.55, s); rm.rotation.set(Math.random(), Math.random() * 6, Math.random()); rm.updateMatrix();
    rocks.setMatrixAt(i, rm.matrix);
    rocks.setColorAt(i, new THREE.Color().setHSL(0.1, 0.05, 0.42 + Math.random() * 0.18));
  }
  rocks.receiveShadow = true;
  scene.add(rocks);
  // 沿岸步道：彎曲的淺色小路
  const pathMat = new THREE.MeshStandardMaterial({ color: 0xc9bfa6, roughness: 1 });
  for (let x = -90; x < 110; x += 1.5) {
    const seg = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.6), pathMat);
    seg.rotation.x = -Math.PI / 2;
    seg.position.set(x, 0.008, LAKE_NEAR + 4.5 + Math.sin(x * 0.05) * 1.6);
    seg.receiveShadow = true;
    scene.add(seg);
  }
  // 對岸山丘
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x3e5a36, roughness: 1, flatShading: true });
  for (let i = 0; i < 9; i++) {
    const hill = new THREE.Mesh(new THREE.SphereGeometry(30 + Math.random() * 25, 12, 8), hillMat);
    hill.scale.y = 0.35 + Math.random() * 0.25;
    hill.position.set(-200 + i * 50 + Math.random() * 20, 0, LAKE_FAR - 35 - Math.random() * 30);
    scene.add(hill);
  }

  // 樹：我方岸邊（避開起降區與關卡走廊）＋對岸
  const treeCount = low ? 70 : 180;
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.18, 1.6, 6), new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: 1 }), treeCount);
  const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.3, 0), new THREE.MeshStandardMaterial({ color: 0x3f6a2c, roughness: 1, flatShading: true }), treeCount);
  trunk.castShadow = crown.castShadow = !low;
  const m = new THREE.Object3D();
  let placed = 0;
  while (placed < treeCount) {
    // 三成種在對岸，七成種在我方（湖岸線以南）
    const farShore = Math.random() < 0.3;
    const x = -110 + Math.random() * 220;
    const z = farShore ? LAKE_FAR - 2 - Math.random() * 25 : LAKE_NEAR + 8 + Math.random() * 90;
    if (x > -6 && x < 26 && z > -12 && z < 12) continue;   // 起降區與關卡走廊保持空曠
    const s = 0.7 + Math.random() * 0.9;
    m.position.set(x, 0.8 * s, z); m.scale.set(s, s, s); m.rotation.set(0, Math.random() * 6, 0); m.updateMatrix();
    trunk.setMatrixAt(placed, m.matrix);
    m.position.set(x, 2.1 * s, z); m.scale.set(s, s * (1.1 + Math.random() * 0.5), s); m.updateMatrix();
    crown.setMatrixAt(placed, m.matrix);
    crown.setColorAt(placed, new THREE.Color().setHSL(0.26 + Math.random() * 0.06, 0.42, 0.24 + Math.random() * 0.1));
    placed++;
  }
  scene.add(trunk, crown);

  // 岸邊白色涼亭（斜屋頂）
  const pavilion = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.7 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(7, 2.6, 4), wallMat);
  base.position.y = 1.3;
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 4.6, 1.6, 4, 1), new THREE.MeshStandardMaterial({ color: 0xe6e6e0, roughness: 0.6 }));
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1.15, 1, 0.75);
  roof.position.y = 3.4;
  pavilion.add(base, roof);
  pavilion.position.set(34, 0, LAKE_NEAR + 8);
  pavilion.traverse((c) => { if (c.isMesh) { c.castShadow = !low; c.receiveShadow = true; } });
  scene.add(pavilion);
  // 對岸建物
  const bTex = windowsTex();
  for (let i = 0; i < (low ? 5 : 10); i++) {
    const w = 6 + Math.random() * 8, h = 6 + Math.random() * 14, d = 6 + Math.random() * 8;
    const tex = bTex.clone(); tex.needsUpdate = true; tex.repeat.set(w / 4, h / 4);
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
    b.position.set(-120 + i * 26 + Math.random() * 10, h / 2, LAKE_FAR - 12 - Math.random() * 15);
    scene.add(b);
  }

  // 遠處風機（會轉）
  const turbines = [];
  const white = new THREE.MeshStandardMaterial({ color: 0xeef2f5, roughness: 0.5 });
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.1, 40, 12), white);
    tower.position.y = 20;
    const nacelle = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 2), white);
    nacelle.position.set(0, 40.5, 0);
    const rotor = new THREE.Group();
    rotor.position.set(2.2, 40.5, 0);
    for (let k = 0; k < 3; k++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.4, 18, 1.1), white);
      blade.position.y = 9;
      const holder = new THREE.Group(); holder.rotation.x = (k * 2 * Math.PI) / 3; holder.add(blade);
      rotor.add(holder);
    }
    g.add(tower, nacelle, rotor);
    g.position.set(-70 + i * 55, 0, -150 - i * 20);
    g.rotation.y = 0.3;
    scene.add(g);
    turbines.push(rotor);
  }

  return {
    sun,
    update(dronePos, dt) {
      // 陰影只算飛行器附近，畫質才會清楚
      sun.position.set(dronePos.x + 18, dronePos.y + 22, dronePos.z + 12);
      sun.target.position.copy(dronePos);
      turbines.forEach((r, i) => { r.rotation.x += dt * (0.6 + i * 0.1); });
    },
  };
}

// ---------------- 關卡物件 ----------------
export function buildGate(group, gate) {
  group.clear();
  const mat = new THREE.MeshStandardMaterial({ map: concreteTex(), color: 0xb9c0c7, roughness: 0.9, transparent: true, opacity: 0.88 });
  const half = gate.width / 2, wall = 3, top = gate.frame + 1.1;
  const box = (y0, y1, z0, z1) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.15, z1 - z0, y1 - y0), mat);
    mesh.position.copy(toThree([gate.x, (y0 + y1) / 2, (z0 + z1) / 2]));
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  box(half, wall, 0, top); box(-wall, -half, 0, top);
  box(-half, half, 0, gate.zMin); box(-half, half, gate.zMax, top);
  // 窄縫邊緣：黃黑警示條
  const stripe = new THREE.MeshStandardMaterial({ color: 0xf0c419, emissive: 0x332700 });
  for (const s of [-1, 1]) {
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.17, gate.zMax - gate.zMin, 0.03), stripe);
    edge.position.copy(toThree([gate.x, s * (half + 0.015), (gate.zMin + gate.zMax) / 2]));
    group.add(edge);
  }
}
export function buildTarget(group, target) {
  group.clear();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.05, 12, 48), new THREE.MeshStandardMaterial({ color: 0x2fd0a0, emissive: 0x0d5a43 }));
  ring.position.copy(toThree(target));
  group.add(ring);
  const pad = new THREE.Mesh(new THREE.CircleGeometry(1.2, 48), new THREE.MeshStandardMaterial({ map: helipadTex(), roughness: 0.9 }));
  pad.rotation.x = -Math.PI / 2;
  pad.position.copy(toThree([target[0], target[1], 0.012]));
  pad.receiveShadow = true;
  group.add(pad);
}

// ---------------- 飛行器模型 ----------------
/**
 * 依物理模型建立 3D 飛行器。回傳 { group, update(thrusts, tilts, dt, showArrows, fMax) }
 * 全向傾轉四軸：白色機身、黑色關節機臂、末端馬達座裝在伺服關節上，會依傾轉角繞機臂轉動（參照使用者提供的畫面，自行建模）。
 * 一般四軸：深灰機身、固定朝上的馬達。
 * 螺旋槳轉速 ∝ √推力；轉快時顯示半透明槳盤（像真的螺旋槳殘影）。
 */
export function buildDrone(model) {
  const group = new THREE.Group();
  const omni = model.kind === "omni";
  const whiteShell = new THREE.MeshPhysicalMaterial({ color: omni ? 0xe9ebee : 0x2a2f36, roughness: 0.38, metalness: 0.05, clearcoat: 0.9, clearcoatRoughness: 0.3 });
  const greyPanel = new THREE.MeshStandardMaterial({ color: 0x9aa2ab, roughness: 0.5, metalness: 0.2 });
  const black = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.45, metalness: 0.3 });
  const carbon = new THREE.MeshPhysicalMaterial({ map: carbonTex(), roughness: 0.35, metalness: 0.2, clearcoat: 0.7 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xb9bec4, roughness: 0.25, metalness: 0.9 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0a0d12, roughness: 0.05, metalness: 0.2, clearcoat: 1 });
  const at = (p) => toThree(p);

  // ---- 機身：主箱體＋圓頂＋前方雙感測窗＋側面格柵 ----
  const bodyLen = omni ? 0.30 : 0.22, bodyW = omni ? 0.17 : 0.13, bodyH = omni ? 0.12 : 0.07;
  const box = new THREE.Mesh(new THREE.BoxGeometry(bodyLen, bodyH, bodyW, 2, 2, 2), whiteShell);
  group.add(box);
  const dome = new THREE.Mesh(new THREE.CapsuleGeometry(bodyW * 0.46, bodyLen * 0.62, 6, 16), whiteShell);
  dome.rotation.z = Math.PI / 2;
  dome.scale.set(1, 1, 0.9);
  dome.position.y = bodyH * 0.42;
  group.add(dome);
  // 前臉兩個深色感測窗
  for (const s of [-1, 1]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.004, bodyH * 0.38, bodyW * 0.3), glass);
    win.position.set(bodyLen / 2 + 0.002, bodyH * 0.18, s * bodyW * 0.22);
    group.add(win);
  }
  // 側面格柵
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.006, 0.002), greyPanel);
    slot.position.set(-0.05 + k * 0.035, bodyH * 0.05, s * (bodyW / 2 + 0.001));
    group.add(slot);
  }
  // 雲台相機（機頭下方）
  const gimbal = new THREE.Group();
  gimbal.position.copy(at([bodyLen / 2 - 0.03, 0, -bodyH / 2 - 0.025]));
  const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.03, 0.05), black);
  yoke.position.y = 0.012;
  const camBall = new THREE.Mesh(new THREE.SphereGeometry(0.026, 20, 14), black);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.01, 20), glass);
  lens.rotation.z = Math.PI / 2;
  lens.position.x = 0.026;
  gimbal.add(yoke, camBall, lens);
  group.add(gimbal);
  // 腳架：全向機型是四支向下的尖腳，一般四軸是滑橇
  if (omni) {
    for (const [x, y] of [[0.09, 0.06], [0.09, -0.06], [-0.09, 0.06], [-0.09, -0.06]]) {
      const fang = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.11, 10), black);
      fang.rotation.x = Math.PI;
      fang.position.copy(at([x, y, -bodyH / 2 - 0.055]));
      group.add(fang);
    }
  } else {
    for (const s of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.08, 8), black);
      leg.position.copy(at([0, s * 0.07, -0.07]));
      const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.2, 8), black);
      skid.rotation.z = Math.PI / 2;
      skid.position.copy(at([0, s * 0.07, -0.11]));
      group.add(leg, skid);
    }
  }

  const rotors = [];
  model.rotors.forEach((rotor) => {
    const end = at(rotor.r);
    const dirOut = end.clone().normalize();
    const root = dirOut.clone().multiplyScalar(bodyW * 0.55);
    // 機臂：根部關節＋黑色臂管
    const armLen = end.length() - root.length() - (omni ? 0.05 : 0.01);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(omni ? 0.016 : 0.012, omni ? 0.02 : 0.015, armLen, 14), omni ? black : carbon);
    arm.position.copy(root.clone().add(dirOut.clone().multiplyScalar(armLen / 2)));
    arm.quaternion.setFromUnitVectors(UP, dirOut);
    group.add(arm);
    if (omni) {
      const knuckle = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.04, 18), black);
      knuckle.position.copy(root);
      group.add(knuckle);
      // 臂端伺服關節（轉軸 = 機臂方向）
      const servo = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.045, 18), black);
      servo.position.copy(end.clone().sub(dirOut.clone().multiplyScalar(0.035)));
      servo.quaternion.setFromUnitVectors(UP, dirOut);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.004, 8, 24), metal);
      ring.position.copy(servo.position);
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirOut);
      group.add(servo, ring);
    }
    // 馬達座（傾轉軸＝機臂方向），內含馬達、螺旋槳、殘影盤、燈
    const pivot = new THREE.Group();
    pivot.position.copy(end);
    const axis = at(rotor.axis).normalize();
    const pod = new THREE.Group();
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.026, omni ? 0.07 : 0.03, 20), black);
    housing.position.y = omni ? 0 : 0.005;
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.024, 24), metal);
    bell.position.y = omni ? 0.047 : 0.03;
    pod.add(housing, bell);
    const propR = omni ? 0.17 : 0.12;
    const prop = new THREE.Group();
    prop.position.y = omni ? 0.063 : 0.045;
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x111316, roughness: 0.55 });
    for (const s of [0, Math.PI]) {
      // 槳葉：根部寬、尖端窄、略帶後掠
      const shape = new THREE.Shape();
      shape.moveTo(0, -0.012); shape.lineTo(propR * 0.6, -0.016); shape.lineTo(propR, -0.004); shape.lineTo(propR * 0.98, 0.006); shape.lineTo(0, 0.012);
      const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.003, bevelEnabled: false }), bladeMat);
      blade.rotation.x = -Math.PI / 2 + 0.16;
      const holder = new THREE.Group(); holder.rotation.y = s; holder.add(blade);
      prop.add(holder);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.014, 14), metal);
    prop.add(hub);
    const blur = new THREE.Mesh(new THREE.CircleGeometry(propR, 48), new THREE.MeshBasicMaterial({ color: 0x5c636b, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    blur.rotation.x = -Math.PI / 2;
    blur.position.y = prop.position.y + 0.002;
    const front = rotor.r[0] > 0;
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.007, 10, 8), new THREE.MeshStandardMaterial({ color: front ? 0x37ff8b : 0xff3b3b, emissive: front ? 0x37ff8b : 0xff3b3b, emissiveIntensity: 2.5 }));
    led.position.y = omni ? -0.04 : -0.012;
    pod.add(prop, blur, led);
    pivot.add(pod);
    group.add(pivot);
    const arrow = new THREE.ArrowHelper(at(rotor.n).normalize(), end, 0.2, 0x2fd0a0, 0.06, 0.04);
    arrow.visible = false;
    group.add(arrow);
    rotors.push({ rotor, pivot, axis, prop, blur, arrow, led, angle: Math.random() * 6 });
  });
  group.traverse((c) => { if (c.isMesh) c.castShadow = true; });
  rotors.forEach(({ blur, arrow }) => { blur.castShadow = false; arrow.traverse((c) => { c.castShadow = false; }); });

  let blink = 0;
  const q = new THREE.Quaternion();
  return {
    group,
    update(thrusts, tilts, dt, showArrows, fMax) {
      blink += dt;
      rotors.forEach((rt, i) => {
        const f = thrusts?.[i] || 0;
        const alpha = model.tilt ? (tilts?.[i] || 0) : 0;
        // 傾轉：繞機臂軸轉 −α（推力方向 = cosα·z ＋ sinα·切線）
        rt.pivot.quaternion.copy(q.setFromAxisAngle(rt.axis, -alpha));
        const speed = Math.sqrt(Math.min(1, Math.abs(f) / fMax)) * 90 * rt.rotor.c;   // rad/s（畫面用）
        rt.angle += speed * dt;
        rt.prop.rotation.y = rt.angle;
        const fast = Math.min(1, Math.abs(speed) / 45);
        rt.blur.material.opacity = 0.34 * fast;
        rt.prop.children.forEach((c) => { if (c.children[0]) c.children[0].visible = fast < 0.85; });
        rt.led.visible = (blink % 1) < 0.85;
        rt.arrow.visible = showArrows;
        if (showArrows) {
          rt.arrow.setDirection(new THREE.Vector3(0, 1, 0).applyQuaternion(rt.pivot.quaternion));
          rt.arrow.setLength(Math.max(0.02, f * 0.03), 0.06, 0.04);
        }
      });
    },
  };
}
