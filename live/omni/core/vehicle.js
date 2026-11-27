// FDE 全驅動飛行實驗室｜機型、推力分配與 6 自由度物理（純函式＋小狀態物件，可在 node 測試）
//
// 兩種機型對照：
//   quad：一般四軸（X 型）。四顆馬達推力都沿機體 z 軸、只能往上推 → 「要平移就必須傾斜」（欠驅動）。
//   omni：全驅動六軸。六顆馬達沿機臂方向交錯傾斜 ±β，並使用可正反轉的螺旋槳 →
//         推力分配矩陣 6×6 滿秩，機體上任何方向的力與力矩都能獨立產生，所以可以
//         「不傾斜就平移」「側身 90° 懸停」「倒飛」「連續 720° 翻滾時仍停在原地」。
// 設計概念參照公開學術資料（全驅動多旋翼、傾斜轉子六軸的推力分配），程式由 FDE 自行撰寫。
import { add, cross, dot, invert, matVec, norm, qFromRotVec, qMul, qNormalize, qRotate, scale, sub, DEG } from "./math.js";

export const G = 9.81;

/** 建立機型參數。rotors：每顆馬達的位置 r（機體）、推力方向 n（機體單位向量）、旋向 c（±1，反扭力方向） */
export function makeModel(kind) {
  const arm = 0.25;          // 機臂長（公尺）
  const kDrag = 0.016;       // 反扭力係數：力矩 = c·kDrag·推力（N·m/N）
  if (kind === "quad") {
    const rotors = [45, 135, 225, 315].map((deg, i) => {
      const a = deg * DEG;
      return { r: [arm * Math.cos(a), arm * Math.sin(a), 0], n: [0, 0, 1], c: i % 2 === 0 ? 1 : -1 };
    });
    return { kind, name: "一般四軸（欠驅動）", mass: 1.5, inertia: [0.03, 0.03, 0.05], fMin: 0, fMax: 9, kDrag, rotors, span: arm + 0.13, thickness: 0.12 };
  }
  // 全驅動六軸：機臂每 60° 一支，推力方向繞機臂軸交錯傾斜 ±35°
  const beta = 35 * DEG;
  const rotors = [0, 60, 120, 180, 240, 300].map((deg, i) => {
    const a = deg * DEG;
    const s = i % 2 === 0 ? 1 : -1;
    // n = z·cosβ + (機臂方向 × z)·sinβ·s
    const n = [s * Math.sin(beta) * Math.sin(a), -s * Math.sin(beta) * Math.cos(a), Math.cos(beta)];
    return { r: [arm * Math.cos(a), arm * Math.sin(a), 0], n, c: i % 2 === 0 ? -1 : 1 };
  });
  return { kind: "omni", name: "全驅動六軸", mass: 1.8, inertia: [0.04, 0.04, 0.07], fMin: -12, fMax: 12, kDrag, rotors, span: arm + 0.13, thickness: 0.12 };
}

/** 推力分配矩陣 A（6×N）：wrench = A·f，wrench = [Fx, Fy, Fz, τx, τy, τz]（機體座標） */
export function allocationMatrix(model) {
  const cols = model.rotors.map(({ r, n, c }) => [...n, ...add(cross(r, n), scale(n, c * model.kDrag))]);
  return [0, 1, 2, 3, 4, 5].map((row) => cols.map((col) => col[row]));
}

/** 預先算好分配所需的反矩陣（全驅動：6×6 直接求反；四軸：只用 Fz、τx、τy、τz 四列） */
export function makeAllocator(model) {
  const A = allocationMatrix(model);
  if (model.kind === "omni") {
    const inv = invert(A);
    if (!inv) throw new Error("allocation matrix is singular");
    return { A, inv, rows: [0, 1, 2, 3, 4, 5] };
  }
  const rows = [2, 3, 4, 5];
  const inv = invert(rows.map((r) => A[r]));
  return { A, inv, rows };
}

/**
 * 把想要的力與力矩（機體座標）分配成每顆馬達推力。
 * 超出馬達能力時，保持力矩優先、把力等比例縮小（姿態先穩住，避免翻覆）。
 * 回傳 { thrusts, saturated, achieved }
 */
export function allocate(model, allocator, force, torque) {
  const solve = (F, T) => {
    const wrench = [...F, ...T];
    return matVec(allocator.inv, allocator.rows.map((r) => wrench[r]));
  };
  let f = solve(force, torque);
  let saturated = false;
  const over = (list) => list.some((v) => v > model.fMax + 1e-9 || v < model.fMin - 1e-9);
  if (over(f)) {
    saturated = true;
    // 二分搜尋：力的比例 k ∈ [0,1]，找出不超限的最大值
    let lo = 0, hi = 1;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (over(solve(scale(force, mid), torque))) hi = mid; else lo = mid;
    }
    f = solve(scale(force, lo), torque);
  }
  f = f.map((v) => Math.max(model.fMin, Math.min(model.fMax, v)));
  const achieved = matVec(allocator.A, f);
  return { thrusts: f, saturated, achieved };
}

/** 新的飛行器狀態 */
export function makeState(position = [0, 0, 0]) {
  return { p: [...position], v: [0, 0, 0], q: [1, 0, 0, 0], w: [0, 0, 0], thrusts: null, landed: position[2] <= 0.001, crashed: false };
}

/**
 * 物理積分一步（半隱式歐拉）。cmd：每顆馬達想要的推力；馬達有一階延遲 tau。
 * 地面：z 不會小於 0；落地且推力不足時視為停在地面。
 */
export function step(model, state, cmd, dt) {
  const tau = 0.04;
  if (!state.thrusts) state.thrusts = cmd.map(() => 0);
  state.thrusts = state.thrusts.map((f, i) => f + (cmd[i] - f) * Math.min(1, dt / tau));

  // 合力與合力矩（機體座標）
  let Fb = [0, 0, 0];
  let Tb = [0, 0, 0];
  model.rotors.forEach(({ r, n, c }, i) => {
    const f = state.thrusts[i];
    Fb = add(Fb, scale(n, f));
    Tb = add(Tb, add(scale(cross(r, n), f), scale(n, c * model.kDrag * f)));
  });
  const Fw = add(add(qRotate(state.q, Fb), [0, 0, -model.mass * G]), scale(state.v, -0.25 * norm(state.v)));   // 空氣阻力 ∝ v²
  const acc = scale(Fw, 1 / model.mass);

  // 角加速度：J·ω̇ = τ − ω×(Jω) − 阻尼
  const J = model.inertia;
  const Jw = [J[0] * state.w[0], J[1] * state.w[1], J[2] * state.w[2]];
  const net = sub(sub(Tb, cross(state.w, Jw)), scale(state.w, 0.002));
  const wdot = [net[0] / J[0], net[1] / J[1], net[2] / J[2]];

  state.v = add(state.v, scale(acc, dt));
  state.w = add(state.w, scale(wdot, dt));
  state.p = add(state.p, scale(state.v, dt));
  state.q = qNormalize(qMul(state.q, qFromRotVec(state.w, dt)));

  // 地面接觸
  if (state.p[2] <= 0) {
    state.p[2] = 0;
    if (state.v[2] < 0) {
      if (state.v[2] < -4) state.crashed = true;   // 落地太猛
      state.v = [state.v[0] * 0.5, state.v[1] * 0.5, 0];
      state.w = scale(state.w, 0.5);
    }
    state.landed = true;
  } else if (state.p[2] > 0.05) {
    state.landed = false;
  }
  return state;
}

/** 飛行器在世界 y 方向（左右）的半寬：把機身當成半徑 span、厚度 thickness 的圓盤 */
export function halfWidthAlong(model, q, axis) {
  const nz = qRotate(q, [0, 0, 1]);
  const c = Math.abs(dot(nz, axis));
  return model.span * Math.sqrt(Math.max(0, 1 - c * c)) + (model.thickness / 2) * c;
}
