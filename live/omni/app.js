// FDE 全驅動飛行實驗室｜3D 畫面、操控輸入（鍵盤／觸控搖桿／遊戲手把）、關卡與 HUD
// 物理與飛控在 core/（純 JS，node 可測）；這裡只負責畫面與輸入。
// 座標轉換：模擬用 ENU（x 東、y 北、z 上），three.js 用 y 朝上 → three = (x, z, −y)。
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { DEG, eulerDeg, norm, tiltDeg } from "./core/math.js";
import { makeModel, makeState, step } from "./core/vehicle.js";
import { control, makeController, makePilot, presetTilt, updatePilot } from "./core/control.js";
import { MISSIONS, makeMission, updateMission } from "./core/missions.js";

const PHYS_DT = 1 / 400;
const params = new URLSearchParams(location.search);
const toThree = (p) => new THREE.Vector3(p[0], p[2], -p[1]);
const quatToThree = (q) => new THREE.Quaternion(q[1], q[3], -q[2], q[0]);

// ---------------- 場景 ----------------
const stage = document.getElementById("om-stage");
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x24384c);
scene.fog = new THREE.Fog(0x24384c, 25, 80);
const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 300);
// 相機貼近一點（飛行器只有約 0.8 公尺寬），手機直式再拉遠一些讓左右都看得到
camera.position.set(-2.4, 3.1, 2.4);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
orbit.maxPolarAngle = Math.PI * 0.49;

scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x1b2530, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(8, 14, 6);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x2b3e2f, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
const grid = new THREE.GridHelper(120, 120, 0x6f8fa8, 0x3d5566);
grid.position.y = 0.002;
scene.add(grid);

// 窄縫牆（slot 關卡）與目標點（noTilt 關卡）
const gateGroup = new THREE.Group();
scene.add(gateGroup);
const targetGroup = new THREE.Group();
scene.add(targetGroup);
function buildGate(gate) {
  gateGroup.clear();
  const mat = new THREE.MeshStandardMaterial({ color: 0x3b5b7a, transparent: true, opacity: 0.42, depthWrite: false });   // 半透明，穿縫時看得到飛行器
  const half = gate.width / 2, wall = 3, top = gate.frame + 1.1;
  const box = (y0, y1, z0, z1) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, z1 - z0, y1 - y0), mat);
    mesh.position.copy(toThree([gate.x, (y0 + y1) / 2, (z0 + z1) / 2]));
    gateGroup.add(mesh);
  };
  box(half, wall, 0, top); box(-wall, -half, 0, top);            // 左右兩片牆
  box(-half, half, 0, gate.zMin); box(-half, half, gate.zMax, top); // 窄縫上下
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.12, gate.zMax - gate.zMin, gate.width)), new THREE.LineBasicMaterial({ color: 0x2fd0a0 }));
  edge.position.copy(toThree([gate.x, 0, (gate.zMin + gate.zMax) / 2]));
  gateGroup.add(edge);
}
function buildTarget(target) {
  targetGroup.clear();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.04, 8, 40), new THREE.MeshBasicMaterial({ color: 0x2fd0a0 }));
  ring.position.copy(toThree(target));
  targetGroup.add(ring);
  const pad = new THREE.Mesh(new THREE.CircleGeometry(0.6, 40), new THREE.MeshBasicMaterial({ color: 0x1d6f57, transparent: true, opacity: 0.5 }));
  pad.rotation.x = -Math.PI / 2;
  pad.position.copy(toThree([target[0], target[1], 0.01]));
  targetGroup.add(pad);
}

// ---------------- 飛行器模型 ----------------
const droneGroup = new THREE.Group();
scene.add(droneGroup);
let rotorMeshes = [];
let arrows = [];
function buildDrone(model) {
  droneGroup.clear();
  rotorMeshes = [];
  arrows = [];
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.07, model.kind === "omni" ? 6 : 4), new THREE.MeshStandardMaterial({ color: 0x2b3f55, metalness: 0.3, roughness: 0.5 }));
  droneGroup.add(body);
  // 機頭標記（紅色）：看得出前方
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.1, 12), new THREE.MeshStandardMaterial({ color: 0xff5a5a }));
  nose.rotation.z = -Math.PI / 2;
  nose.position.copy(toThree([0.14, 0, 0]));
  droneGroup.add(nose);
  // 機腹標記（黃色）：倒飛時看得出上下
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), new THREE.MeshStandardMaterial({ color: 0xffd27a }));
  belly.position.copy(toThree([0, 0, -0.05]));
  droneGroup.add(belly);
  const armMat = new THREE.MeshStandardMaterial({ color: 0x8aa0b6, metalness: 0.4, roughness: 0.4 });
  model.rotors.forEach(({ r, n }, i) => {
    const end = toThree(r);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, end.length(), 8), armMat);
    arm.position.copy(end.clone().multiplyScalar(0.5));
    arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().normalize());
    droneGroup.add(arm);
    // 螺旋槳盤面：法線對準推力方向 n（全驅動會看到交錯傾斜）
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.008, 28), new THREE.MeshStandardMaterial({ color: i % 2 ? 0x2fd0a0 : 0x4c8bd6, transparent: true, opacity: 0.45 }));
    disc.position.copy(end);
    disc.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), toThree(n).normalize());
    droneGroup.add(disc);
    rotorMeshes.push(disc);
    const arrow = new THREE.ArrowHelper(toThree(n).normalize(), end, 0.2, 0x2fd0a0, 0.06, 0.04);
    droneGroup.add(arrow);
    arrows.push({ arrow, n: toThree(n).normalize(), origin: end });
  });
}

// 飛行軌跡
const trailMax = 600;
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(trailMax * 3), 3));
const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0x4c8bd6, transparent: true, opacity: 0.6 }));
scene.add(trail);
let trailCount = 0;
function pushTrail(p) {
  const arr = trailGeo.attributes.position.array;
  if (trailCount >= trailMax) { arr.copyWithin(0, 3); trailCount = trailMax - 1; }
  const v = toThree(p);
  arr.set([v.x, v.y, v.z], trailCount * 3);
  trailCount++;
  trailGeo.setDrawRange(0, trailCount);
  trailGeo.attributes.position.needsUpdate = true;
}

// ---------------- 模擬狀態 ----------------
let mode = params.get("mode") === "quad" ? "quad" : "omni";
let model, ctrl, state, pilot, mission = null, lastOut = null, startPoint = [0, 0, 2];

function reset(start = startPoint) {
  startPoint = [...start];
  model = makeModel(mode);
  ctrl = makeController(model);
  state = makeState(start);
  state.landed = false;
  pilot = makePilot(start);
  lastOut = null;
  trailCount = 0;
  buildDrone(model);
  const prev = droneGroup.position.clone();
  droneGroup.position.copy(toThree(start));
  camera.position.add(droneGroup.position.clone().sub(prev));
  orbit.target.copy(droneGroup.position);
}

function setMode(next) {
  mode = next;
  document.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  document.querySelectorAll("[data-preset]").forEach((b) => { b.disabled = mode !== "omni" && b.dataset.preset !== "reset"; });
  document.querySelectorAll("[data-hold]").forEach((b) => { b.disabled = mode !== "omni"; });
  document.getElementById("om-quad-note").hidden = mode === "omni";
  if (mission) startMission(mission.def.id); else reset();
}

function startMission(id) {
  if (!id) { mission = null; gateGroup.clear(); targetGroup.clear(); reset([0, 0, 2]); renderMissionButtons(); return; }
  mission = makeMission(id);
  gateGroup.clear(); targetGroup.clear();
  if (mission.def.gate) buildGate(mission.def.gate);
  if (mission.def.target) buildTarget(mission.def.target);
  reset(mission.def.start);
  renderMissionButtons();
}

function preset(name) {
  if (name === "reset") { reset(mission ? mission.def.start : [0, 0, 2]); if (mission) startMission(mission.def.id); return; }
  if (mode !== "omni") return;
  if (name === "flip720") { pilot.auto = { type: "roll", total: 720 * DEG, done: 0 }; return; }
  pilot.tiltQ = presetTilt(name);
  pilot.auto = null;
}

// ---------------- 輸入 ----------------
const keys = new Set();
window.addEventListener("keydown", (e) => {
  if (e.code === "Space") { preset("reset"); e.preventDefault(); return; }
  keys.add(e.code);
  if (e.code.startsWith("Arrow")) e.preventDefault();
});
window.addEventListener("keyup", (e) => keys.delete(e.code));
const k = (a, b) => (keys.has(a) ? 1 : 0) - (keys.has(b) ? 1 : 0);

// 觸控搖桿
const sticks = { left: [0, 0], right: [0, 0] };
document.querySelectorAll(".om-stick").forEach((el) => {
  const knob = el.querySelector("i");
  const name = el.dataset.stick;
  let id = null;
  const move = (e) => {
    const rect = el.getBoundingClientRect();
    const r = rect.width / 2;
    let x = (e.clientX - rect.left - r) / r, y = (e.clientY - rect.top - r) / r;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    sticks[name] = [x, -y];
    knob.style.transform = `translate(${x * r * 0.6}px, ${y * r * 0.6}px)`;
  };
  el.addEventListener("pointerdown", (e) => { id = e.pointerId; el.setPointerCapture(id); move(e); });
  el.addEventListener("pointermove", (e) => { if (e.pointerId === id) move(e); });
  const end = (e) => { if (e.pointerId !== id) return; id = null; sticks[name] = [0, 0]; knob.style.transform = ""; };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
});
// 按住滾轉／俯仰
const holds = new Set();
document.querySelectorAll("[data-hold]").forEach((b) => {
  const on = (e) => { e.preventDefault(); holds.add(b.dataset.hold); b.classList.add("held"); };
  const off = () => { holds.delete(b.dataset.hold); b.classList.remove("held"); };
  b.addEventListener("pointerdown", on);
  b.addEventListener("pointerup", off);
  b.addEventListener("pointerleave", off);
  b.addEventListener("pointercancel", off);
});

const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v);
function readInput() {
  if (window.__omni?.testInput) return window.__omni.testInput;
  const input = {
    fwd: k("KeyW", "KeyS") + sticks.right[1],
    left: k("KeyA", "KeyD") - sticks.right[0],
    up: k("KeyR", "KeyF") + sticks.left[1],
    yaw: k("KeyQ", "KeyE") - sticks.left[0],
    roll: k("ArrowRight", "ArrowLeft") + (holds.has("roll+") ? 1 : 0) - (holds.has("roll-") ? 1 : 0),
    pitch: k("ArrowUp", "ArrowDown") + (holds.has("pitch+") ? 1 : 0) - (holds.has("pitch-") ? 1 : 0),
  };
  const pad = navigator.getGamepads ? [...navigator.getGamepads()].find(Boolean) : null;
  if (pad) {
    const a = pad.axes, btn = (i) => (pad.buttons[i]?.value || 0);
    input.yaw += -dz(a[0] || 0);
    input.up += -dz(a[1] || 0);
    input.left += -dz(a[2] || 0);
    input.fwd += -dz(a[3] || 0);
    input.roll += btn(5) - btn(4);
    input.pitch += btn(7) - btn(6);
  }
  for (const key of Object.keys(input)) input[key] = Math.max(-1, Math.min(1, input[key]));
  return input;
}

// ---------------- HUD ----------------
const readout = document.getElementById("om-readout");
const thrustBox = document.getElementById("om-thrusts");
const statusEl = document.getElementById("om-mission-status");
const progressEl = document.getElementById("om-progress");
function renderMissionButtons() {
  const box = document.getElementById("om-missions");
  box.innerHTML = "";
  const free = document.createElement("button");
  free.textContent = "自由飛行";
  free.classList.toggle("active", !mission);
  free.onclick = () => startMission(null);
  box.append(free);
  for (const def of MISSIONS) {
    const b = document.createElement("button");
    b.textContent = def.title;
    b.dataset.mission = def.id;
    b.classList.toggle("active", mission?.def.id === def.id);
    b.onclick = () => startMission(def.id);
    box.append(b);
  }
}
let hudTimer = 0;
function updateHud() {
  const [roll, pitch, yaw] = eulerDeg(state.q);
  const speed = norm(state.v);
  readout.innerHTML = `機型 <b>${model.name}</b><br>`
    + `位置 x ${state.p[0].toFixed(1)}　y ${state.p[1].toFixed(1)}　高 <b>${state.p[2].toFixed(1)}</b> m<br>`
    + `速度 <b>${speed.toFixed(1)}</b> m/s　傾角 <b>${tiltDeg(state.q).toFixed(0)}°</b><br>`
    + `滾轉 ${roll.toFixed(0)}°　俯仰 ${pitch.toFixed(0)}°　航向 ${yaw.toFixed(0)}°`
    + (lastOut?.saturated ? `<br><span class="om-sat">馬達推力已達上限</span>` : "");
  const thrusts = state.thrusts || model.rotors.map(() => 0);
  thrustBox.innerHTML = thrusts.map((f, i) => {
    const frac = Math.min(1, Math.abs(f) / model.fMax) * 50;
    const style = f >= 0 ? `left:50%;width:${frac}%;background:#2fd0a0` : `right:50%;width:${frac}%;background:#ff6b6b`;
    return `<div class="om-thrust"><span>M${i + 1}</span><div class="bar"><i style="${style}"></i></div><b>${f.toFixed(1)}N</b></div>`;
  }).join("");
  if (mission) {
    statusEl.className = `om-mission-status ${mission.status === "running" ? "" : mission.status}`;
    statusEl.textContent = (mission.status === "success" ? "✓ 成功：" : mission.status === "failed" ? "✗ 失敗：" : `${mission.def.title}：`) + mission.message;
    progressEl.style.width = `${(mission.progress * 100).toFixed(0)}%`;
  } else {
    statusEl.className = "om-mission-status";
    statusEl.textContent = mode === "omni" ? "自由飛行：試試「側身 90°」後再前後左右移動，位置與姿態互不影響。" : "自由飛行：往前飛時注意機身會往前傾。";
    progressEl.style.width = "0%";
  }
}

// ---------------- 主迴圈 ----------------
let last = performance.now();
let acc = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  acc += dt;
  const input = readInput();
  while (acc >= PHYS_DT) {
    updatePilot(pilot, input, PHYS_DT, model, state);
    lastOut = control(ctrl, state, pilot);
    step(model, state, lastOut.thrusts, PHYS_DT);
    if (mission) updateMission(mission, model, state, PHYS_DT);
    acc -= PHYS_DT;
  }
  // 更新 3D
  const prev = droneGroup.position.clone();
  droneGroup.position.copy(toThree(state.p));
  droneGroup.quaternion.copy(quatToThree(state.q));
  camera.position.add(droneGroup.position.clone().sub(prev));   // 相機跟著飛行器平移
  orbit.target.copy(droneGroup.position);
  const thrusts = state.thrusts || [];
  arrows.forEach(({ arrow, n }, i) => {
    const f = thrusts[i] || 0;
    arrow.setDirection(f >= 0 ? n : n.clone().negate());
    arrow.setLength(Math.max(0.02, Math.abs(f) * 0.035), 0.06, 0.04);
    arrow.setColor(f >= 0 ? 0x2fd0a0 : 0xff6b6b);
  });
  rotorMeshes.forEach((disc, i) => { disc.material.opacity = 0.25 + Math.min(0.5, Math.abs(thrusts[i] || 0) / model.fMax); });
  if ((hudTimer += dt) > 0.1) { hudTimer = 0; updateHud(); pushTrail(state.p); }
  orbit.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.fov = w < h ? 70 : 55;   // 手機直式：視角放寬
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);

// ---------------- 介面事件 ----------------
document.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
document.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => preset(b.dataset.preset)));
const help = document.getElementById("om-help");
document.getElementById("om-help-btn").addEventListener("click", () => { help.hidden = false; });
document.getElementById("om-help-close").addEventListener("click", () => { help.hidden = true; });
help.addEventListener("click", (e) => { if (e.target === help) help.hidden = true; });

// 給自動化測試讀取狀態用（一般使用不會用到）
window.__omni = {
  testInput: null,
  get state() { return { p: state.p, v: state.v, tilt: tiltDeg(state.q), mode, mission: mission && { id: mission.def.id, status: mission.status, message: mission.message } }; },
  setMode, startMission, preset,
};

resize();
setMode(mode);
const startId = params.get("mission");
if (startId && MISSIONS.some((m) => m.id === startId)) startMission(startId); else renderMissionButtons();
requestAnimationFrame(frame);
