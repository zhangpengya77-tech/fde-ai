// FDE 全驅動飛行實驗室｜機型、推力分配與 6 自由度物理（純函式＋小狀態物件，可在 node 測試）
//
// 兩種機型對照：
//   quad：一般四軸（X 型）。四顆馬達推力都沿機體 z 軸、只能往上推 → 「要平移就必須傾斜」（欠驅動）。
//   omni：全向傾轉四軸。同樣是 X 型四軸，但每支機臂末端的馬達座裝在伺服關節上，可以繞「機臂軸」
//         連續轉動（傾轉角 α）。每顆馬達的推力方向 = cosα·機體 z ＋ sinα·切線方向，
//         4 個推力 ＋ 4 個傾轉角 → 機體上任何方向的力與力矩都能獨立產生（全驅動），
//         所以可以「不傾斜就平移」「側身 90° 懸停」「倒飛」「連續 720° 翻滾時仍停在原地」。
// 2026-11-27 依使用者提供的參考畫面（關節式機臂、可傾轉馬達座的四軸）改成傾轉四軸；
// 概念參照公開的傾轉旋翼全驅動四軸研究，程式由 FDE 自行撰寫。
import { add, cross, dot, invert, matVec, norm, qFromRotVec, qMul, qNormalize, qRotate, scale, sub, transpose, DEG } from "./math.js";

export const G = 9.81;

/** 建立機型參數。rotors：位置 r、基本推力方向 n（機體 z）、切線方向 t（傾轉時推力往這邊偏）、旋向 c */
export function makeModel(kind) {
  const kDrag = 0.016;       // 反扭力係數：力矩 = c·kDrag·推力（N·m/N）
  const quadRotors = (arm) => [45, 135, 225, 315].map((deg, i) => {
    const a = deg * DEG;
    const er = [Math.cos(a), Math.sin(a), 0];
    return { r: scale(er, arm), n: [0, 0, 1], t: cross([0, 0, 1], er), axis: er, c: i % 2 === 0 ? 1 : -1 };
  });
  if (kind === "quad") {
    return { kind, name: "一般四軸（欠驅動）", mass: 1.5, inertia: [0.03, 0.03, 0.05], fMin: 0, fMax: 9, kDrag, rotors: quadRotors(0.25), tilt: false, span: 0.25 + 0.13, thickness: 0.12 };
  }
  return { kind: "omni", name: "全向傾轉四軸", mass: 2.0, inertia: [0.05, 0.05, 0.08], fMin: 0, fMax: 14, kDrag, rotors: quadRotors(0.3), tilt: true, tiltRate: 12, span: 0.3 + 0.17, thickness: 0.14 };
}

/** 傾轉角 α 時的推力方向（機體座標） */
export const rotorDir = (rotor, alpha) => add(scale(rotor.n, Math.cos(alpha)), scale(rotor.t, Math.sin(alpha)));

/**
 * 推力分配矩陣 A：wrench = A·u，wrench = [Fx, Fy, Fz, τx, τy, τz]（機體座標）
 *   一般四軸：u = 4 顆推力（6×4）
 *   傾轉四軸：u = 每顆馬達的「垂直分量 v、切線分量 h」共 8 個（6×8），推力 = √(v²+h²)、傾轉角 = atan2(h, v)
 */
export function allocationMatrix(model) {
  const column = (r, d, c) => [...d, ...add(cross(r, d), scale(d, c * model.kDrag))];
  const cols = [];
  for (const rotor of model.rotors) {
    cols.push(column(rotor.r, rotor.n, rotor.c));
    if (model.tilt) cols.push(column(rotor.r, rotor.t, rotor.c));
  }
  return [0, 1, 2, 3, 4, 5].map((row) => cols.map((col) => col[row]));
}

/** 預先算好分配所需的矩陣（傾轉四軸：最小範數偽逆 Aᵀ(AAᵀ)⁻¹；一般四軸：只用 Fz、τx、τy、τz 四列求反） */
export function makeAllocator(model) {
  const A = allocationMatrix(model);
  if (model.tilt) {
    const At = transpose(A);
    const AAt = A.map((row) => At[0].map((_, j) => row.reduce((s, v, k) => s + v * At[k][j], 0)));
    const inv = invert(AAt);
    if (!inv) throw new Error("allocation matrix is rank deficient");
    const pinv = At.map((row) => inv[0].map((_, j) => row.reduce((s, v, k) => s + v * inv[k][j], 0)));
    return { A, inv: pinv, rows: [0, 1, 2, 3, 4, 5] };
  }
  const rows = [2, 3, 4, 5];
  return { A, inv: invert(rows.map((r) => A[r])), rows };
}

/**
 * 把想要的力與力矩（機體座標）分配成每顆馬達的推力（與傾轉角）。
 * 超出馬達能力時，保持力矩優先、把力等比例縮小（姿態先穩住，避免翻覆）。
 * 回傳 { thrusts, tilts, saturated, achieved }
 */
export function allocate(model, allocator, force, torque) {
  const solve = (F, T) => {
    const wrench = [...F, ...T];
    const u = matVec(allocator.inv, allocator.rows.map((r) => wrench[r]));
    if (!model.tilt) return { thrusts: u, tilts: null };
    const thrusts = [], tilts = [];
    for (let i = 0; i < model.rotors.length; i++) {
      const v = u[2 * i], h = u[2 * i + 1];
      thrusts.push(Math.hypot(v, h));
      tilts.push(Math.atan2(h, v));
    }
    return { thrusts, tilts };
  };
  const over = (s) => s.thrusts.some((v) => v > model.fMax + 1e-9 || v < model.fMin - 1e-9);
  let sol = solve(force, torque);
  let saturated = false;
  if (over(sol)) {
    saturated = true;
    let lo = 0, hi = 1;   // 二分搜尋：力的比例
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (over(solve(scale(force, mid), torque))) hi = mid; else lo = mid;
    }
    sol = solve(scale(force, lo), torque);
  }
  const thrusts = sol.thrusts.map((v) => Math.max(model.fMin, Math.min(model.fMax, v)));
  const achieved = wrenchOf(model, thrusts, sol.tilts);
  return { thrusts, tilts: sol.tilts, saturated, achieved };
}

/** 由推力與傾轉角算出機體合力與合力矩 [Fx,Fy,Fz,τx,τy,τz] */
export function wrenchOf(model, thrusts, tilts) {
  let F = [0, 0, 0], T = [0, 0, 0];
  model.rotors.forEach((rotor, i) => {
    const d = model.tilt ? rotorDir(rotor, tilts?.[i] || 0) : rotor.n;
    const f = thrusts[i];
    F = add(F, scale(d, f));
    T = add(T, add(scale(cross(rotor.r, d), f), scale(d, rotor.c * model.kDrag * f)));
  });
  return [...F, ...T];
}

/** 新的飛行器狀態 */
export function makeState(position = [0, 0, 0]) {
  return { p: [...position], v: [0, 0, 0], q: [1, 0, 0, 0], w: [0, 0, 0], thrusts: null, tilts: null, landed: position[2] <= 0.001, crashed: false };
}

/** 角度差取最短方向（−π～π） */
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * 物理積分一步（半隱式歐拉）。cmd：每顆馬達想要的推力；tiltCmd：想要的傾轉角（只有傾轉四軸用）。
 * 馬達有一階延遲；伺服有最大轉速 tiltRate（rad/s），走最短方向。地面：z 不會小於 0。
 */
export function step(model, state, cmd, dt, tiltCmd = null) {
  const tau = 0.04;
  if (!state.thrusts) state.thrusts = cmd.map(() => 0);
  state.thrusts = state.thrusts.map((f, i) => f + (cmd[i] - f) * Math.min(1, dt / tau));
  if (model.tilt) {
    if (!state.tilts) state.tilts = model.rotors.map(() => 0);
    if (tiltCmd) {
      const maxStep = model.tiltRate * dt;
      state.tilts = state.tilts.map((a, i) => {
        const d = wrapPi(tiltCmd[i] - a);
        return wrapPi(a + Math.max(-maxStep, Math.min(maxStep, d)));
      });
    }
  }

  const wrench = wrenchOf(model, state.thrusts, state.tilts);
  const Fb = wrench.slice(0, 3), Tb = wrench.slice(3);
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

/** 飛行器在某個世界方向上的半寬：把機身當成半徑 span、厚度 thickness 的圓盤 */
export function halfWidthAlong(model, q, axis) {
  const nz = qRotate(q, [0, 0, 1]);
  const c = Math.abs(dot(nz, axis));
  return model.span * Math.sqrt(Math.max(0, 1 - c * c)) + (model.thickness / 2) * c;
}
