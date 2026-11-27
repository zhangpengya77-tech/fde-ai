// FDE 全驅動飛行實驗室｜主程式：操控輸入（鍵盤／觸控搖桿／遊戲手把）、關卡、HUD、主迴圈
// 物理與飛控在 core/（純 JS，node 可測）；擬真畫面在 scene.js。
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { DEG, eulerDeg, norm, tiltDeg } from "./core/math.js";
import { makeModel, makeState, step } from "./core/vehicle.js";
import { control, makeController, makePilot, presetTilt, updatePilot } from "./core/control.js";
import { MISSIONS, makeMission, updateMission } from "./core/missions.js";
import { buildDrone, buildGate, buildTarget, buildWorld, lowQuality, quatToThree, setupRenderer, toThree } from "./scene.js?v=5";

const PHYS_DT = 1 / 400;
const params = new URLSearchParams(location.search);
const LOW = lowQuality();

// ---------------- 場景 ----------------
const stage = document.getElementById("om-stage");
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, LOW ? 1.5 : 2));
setupRenderer(renderer, LOW);
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
const world = buildWorld(scene, renderer, LOW);
const camera = new THREE.PerspectiveCamera(55, 1, 0.03, 900);
// 相機在飛行器南側、略高於飛行器（約平視），往北看得到天空與湖面，像參照畫面的空拍視角
// 注意：這是相對於「看點」的偏移（reset 時會把看點移到飛行器上方 LOOK_UP，相機跟著平移）
camera.position.set(1.1, -0.3, 2.5);
// 相機看的點比飛行器高一點（略仰視），畫面上半部是天空與湖岸，飛行器在中間偏下
const LOOK_UP = new THREE.Vector3(0, 0.45, 0);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
orbit.maxPolarAngle = Math.PI * 0.495;
orbit.minDistance = 0.8;
orbit.maxDistance = 25;

const gateGroup = new THREE.Group();
const targetGroup = new THREE.Group();
scene.add(gateGroup, targetGroup);

// 飛行器（換機型時重建）
let drone = null;
function setDrone(model) {
  if (drone) scene.remove(drone.group);
  drone = buildDrone(model);
  scene.add(drone.group);
}

// 飛行軌跡
const trailMax = 600;
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(trailMax * 3), 3));
const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0x2b6fd6, transparent: true, opacity: 0.55 }));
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
let showArrows = false;

function reset(start = startPoint) {
  startPoint = [...start];
  model = makeModel(mode);
  ctrl = makeController(model);
  state = makeState(start);
  state.landed = false;
  pilot = makePilot(start);
  lastOut = null;
  trailCount = 0;
  setDrone(model);
  const target = toThree(start).add(LOOK_UP);
  camera.position.add(target.clone().sub(orbit.target));
  orbit.target.copy(target);
  drone.group.position.copy(toThree(start));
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
  gateGroup.clear(); targetGroup.clear();
  if (!id) { mission = null; reset([0, 0, 2]); renderMissionButtons(); return; }
  mission = makeMission(id);
  if (mission.def.gate) buildGate(gateGroup, mission.def.gate);
  if (mission.def.target) buildTarget(targetGroup, mission.def.target);
  reset(mission.def.start);
  renderMissionButtons();
}

function preset(name) {
  if (name === "reset") { if (mission) startMission(mission.def.id); else reset([0, 0, 2]); return; }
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
    // 傾轉四軸另外顯示每顆馬達座的傾轉角
    const tilt = model.tilt && state.tilts ? ` ${(state.tilts[i] / DEG).toFixed(0)}°` : "";
    return `<div class="om-thrust"><span>M${i + 1}</span><div class="bar"><i style="${style}"></i></div><b>${f.toFixed(1)}N${tilt}</b></div>`;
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
    step(model, state, lastOut.thrusts, PHYS_DT, lastOut.tilts);
    if (mission) updateMission(mission, model, state, PHYS_DT);
    acc -= PHYS_DT;
  }
  // 飛行器與相機：相機跟著平移（保留使用者自己轉的角度），稍微平滑
  const pos = toThree(state.p);
  drone.group.position.copy(pos);
  drone.group.quaternion.copy(quatToThree(state.q));
  const follow = pos.clone().add(LOOK_UP).sub(orbit.target).multiplyScalar(Math.min(1, dt * 8));
  camera.position.add(follow);
  orbit.target.add(follow);
  drone.update(state.thrusts, state.tilts, dt, showArrows, model.fMax);
  world.update(pos, dt);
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
document.getElementById("om-arrows").addEventListener("change", (e) => { showArrows = e.target.checked; });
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
