// FDE 全驅動飛行實驗室｜飛控（位置控制＋姿態控制＋推力分配）與操控輸入
//
// 「操控員」pilot 保存想要的位置、航向與姿態：
//   位置：搖桿給速度，積分成目標位置（放開搖桿就定點懸停）。
//   航向 yaw：兩種機型都能轉。
//   姿態 tiltQ（全驅動才有）：在「航向座標系」裡的滾轉／俯仰，可連續轉超過 360°。
// 一般四軸的姿態由位置控制決定（要往哪飛就往哪傾），操控員不能另外指定，這正是兩種機型的差別。
import { add, clamp, cross, dot, norm, qAxisAngle, qConj, qMul, qNormalize, qRotate, qToMat, matToQ, scale, sub, DEG } from "./math.js";
import { allocate, makeAllocator, G } from "./vehicle.js";

export const LIMITS = { vXY: 4, vZ: 2, yawRate: 90 * DEG, attRate: 120 * DEG, flipRate: 240 * DEG, maxTiltQuad: 40 * DEG };

export function makePilot(position = [0, 0, 0]) {
  return { target: [...position], vel: [0, 0, 0], yaw: 0, tiltQ: [1, 0, 0, 0], rate: [0, 0, 0], auto: null, flipDone: 0 };
}

/** 依目前航向的水平前方、左方 */
const headingAxes = (yaw) => [[Math.cos(yaw), Math.sin(yaw), 0], [-Math.sin(yaw), Math.cos(yaw), 0]];

/**
 * 每一幀更新操控員命令。input：{ fwd, left, up, yaw, roll, pitch }（−1～1）
 * auto：{ type: "roll"|"pitch", total: 弧度 } 自動連續翻滾（例如 720°）
 */
export function updatePilot(pilot, input, dt, model, state) {
  pilot.yaw += (input.yaw || 0) * LIMITS.yawRate * dt;
  const [fwd, left] = headingAxes(pilot.yaw);
  const vxy = add(scale(fwd, (input.fwd || 0) * LIMITS.vXY), scale(left, (input.left || 0) * LIMITS.vXY));
  pilot.vel = [vxy[0], vxy[1], (input.up || 0) * LIMITS.vZ];
  pilot.target = add(pilot.target, scale(pilot.vel, dt));
  if (pilot.target[2] < 0) pilot.target[2] = 0;
  // 目標離實際位置太遠（例如撞牆或推力不足）時把目標拉回，避免放開搖桿後暴衝
  const gap = sub(pilot.target, state.p);
  if (norm(gap) > 3) pilot.target = add(state.p, scale(gap, 3 / norm(gap)));

  pilot.rate = [0, 0, 0];
  if (model.kind !== "omni") return pilot;
  // 姿態速率（航向座標系：x 前方滾轉軸、y 左方俯仰軸）
  let roll = (input.roll || 0) * LIMITS.attRate;
  let pitch = (input.pitch || 0) * LIMITS.attRate;
  if (pilot.auto) {
    const stepAngle = Math.min(LIMITS.flipRate * dt, pilot.auto.total - pilot.auto.done);
    if (pilot.auto.type === "roll") roll = stepAngle / dt; else pitch = stepAngle / dt;
    pilot.auto.done += stepAngle;
    if (pilot.auto.done >= pilot.auto.total - 1e-9) { pilot.flipDone += pilot.auto.total; pilot.auto = null; }
  }
  pilot.rate = [roll, pitch, 0];
  if (roll || pitch) {
    const dq = qMul(qAxisAngle([1, 0, 0], roll * dt), qAxisAngle([0, 1, 0], pitch * dt));
    pilot.tiltQ = qNormalize(qMul(dq, pilot.tiltQ));
  }
  return pilot;
}

/** 預設姿態（全驅動）：level 水平、side 側身 90°、inverted 倒飛 180°、nose 機頭朝下 90° */
export function presetTilt(name) {
  if (name === "side") return qAxisAngle([1, 0, 0], 90 * DEG);
  if (name === "inverted") return qAxisAngle([1, 0, 0], 180 * DEG);
  if (name === "nose") return qAxisAngle([0, 1, 0], 90 * DEG);
  return [1, 0, 0, 0];
}

export function makeController(model) {
  return { model, allocator: makeAllocator(model), kp: 4, kd: 3.4, kr: 160, kw: 26 };
}

/** 想要的姿態四元數 */
export function desiredAttitude(ctrl, pilot, forceWorld) {
  const yawQ = qAxisAngle([0, 0, 1], pilot.yaw);
  if (ctrl.model.kind === "omni") return qMul(yawQ, pilot.tiltQ);
  // 一般四軸：機體 z 軸對準需要的合力方向（限制最大傾角），機頭朝航向
  let zd = scale(forceWorld, 1 / Math.max(norm(forceWorld), 1e-6));
  const tilt = Math.acos(clamp(zd[2], -1, 1));
  if (tilt > LIMITS.maxTiltQuad) {
    const h = Math.hypot(zd[0], zd[1]) || 1;
    zd = [zd[0] / h * Math.sin(LIMITS.maxTiltQuad), zd[1] / h * Math.sin(LIMITS.maxTiltQuad), Math.cos(LIMITS.maxTiltQuad)];
  }
  const xc = [Math.cos(pilot.yaw), Math.sin(pilot.yaw), 0];
  const yd = scale(cross(zd, xc), 1 / (norm(cross(zd, xc)) || 1));
  const xd = cross(yd, zd);
  return matToQ([[xd[0], yd[0], zd[0]], [xd[1], yd[1], zd[1]], [xd[2], yd[2], zd[2]]]);
}

/**
 * 飛控一次：回傳 { thrusts, qd, forceWorld, saturated }
 * 位置環 → 需要的世界合力；姿態環（四元數誤差 PD＋角速度前饋）→ 力矩；最後做推力分配。
 */
export function control(ctrl, state, pilot) {
  const m = ctrl.model;
  const posErr = sub(pilot.target, state.p);
  const velErr = sub(pilot.vel, state.v);
  let acc = add(scale(posErr, ctrl.kp), scale(velErr, ctrl.kd));
  const h = Math.hypot(acc[0], acc[1]);
  if (h > 7) acc = [acc[0] * 7 / h, acc[1] * 7 / h, acc[2]];
  acc[2] = clamp(acc[2], -6, 8);
  const forceWorld = scale(add(acc, [0, 0, G]), m.mass);

  const qd = desiredAttitude(ctrl, pilot, forceWorld);
  // 姿態誤差（機體座標）：qe = q_d⁻¹ ⊗ q，取短路徑
  let qe = qMul(qConj(qd), state.q);
  if (qe[0] < 0) qe = qe.map((v) => -v);
  const eR = [2 * qe[1], 2 * qe[2], 2 * qe[3]];
  // 角速度前饋：操控員要求的翻滾速率（航向座標系）轉到機體座標
  const yawQ = qAxisAngle([0, 0, 1], pilot.yaw);
  const wd = qRotate(qConj(state.q), qRotate(yawQ, pilot.rate));
  const J = m.inertia;
  const torque = [0, 1, 2].map((i) => J[i] * (-ctrl.kr * eR[i] - ctrl.kw * (state.w[i] - wd[i])));

  // 機體座標的力：全驅動直接用整個合力；四軸只能沿機體 z 軸推
  const Fb = qRotate(qConj(state.q), forceWorld);
  const force = m.kind === "omni" ? Fb : [0, 0, Math.max(0, dot(forceWorld, qRotate(state.q, [0, 0, 1])))];
  const result = allocate(m, ctrl.allocator, force, torque);
  // 起飛前在地面且目標也在地面：關閉馬達
  if (state.landed && pilot.target[2] < 0.05) result.thrusts = result.thrusts.map(() => 0);
  // tilts：傾轉四軸每顆馬達座要轉到的角度（一般四軸為 null）
  return { thrusts: result.thrusts, tilts: result.tilts, qd, forceWorld, saturated: result.saturated };
}

export { qToMat };
