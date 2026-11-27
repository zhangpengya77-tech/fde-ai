// FDE 全驅動飛行實驗室｜向量、四元數、矩陣小工具（純函式，不依賴 three.js，方便 node 測試）
// 座標系：世界座標 ENU（x 東、y 北、z 上）；機體座標 x 前、y 左、z 上；四元數 [w, x, y, z]，代表機體→世界的旋轉。

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a) => { const n = norm(a); return n > 1e-12 ? scale(a, 1 / n) : [0, 0, 0]; };
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const DEG = Math.PI / 180;

// ---- 四元數 ----
export const qIdentity = () => [1, 0, 0, 0];
export function qMul(a, b) {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}
export const qConj = (q) => [q[0], -q[1], -q[2], -q[3]];
export function qNormalize(q) { const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]; }
/** 繞 axis（單位向量）轉 angle（弧度） */
export function qAxisAngle(axis, angle) { const s = Math.sin(angle / 2); return [Math.cos(angle / 2), axis[0] * s, axis[1] * s, axis[2] * s]; }
/** 以角速度向量 w（rad/s）積分 dt 秒所產生的小旋轉 */
export function qFromRotVec(w, dt) {
  const angle = norm(w) * dt;
  return angle < 1e-12 ? qIdentity() : qAxisAngle(scale(w, 1 / norm(w)), angle);
}
/** 用四元數 q 旋轉向量 v（機體→世界） */
export function qRotate(q, v) {
  const t = scale(cross([q[1], q[2], q[3]], v), 2);
  return add(add(v, scale(t, q[0])), cross([q[1], q[2], q[3]], t));
}
/** 四元數 → 3×3 旋轉矩陣（列為主），欄向量就是機體 x、y、z 軸在世界座標的方向 */
export function qToMat(q) {
  const [w, x, y, z] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}
/** 旋轉矩陣 → 四元數 */
export function matToQ(m) {
  const tr = m[0][0] + m[1][1] + m[2][2];
  let q;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [0.25 * s, (m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s];
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2;
    q = [(m[2][1] - m[1][2]) / s, 0.25 * s, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s];
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2;
    q = [(m[0][2] - m[2][0]) / s, (m[0][1] + m[1][0]) / s, 0.25 * s, (m[1][2] + m[2][1]) / s];
  } else {
    const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2;
    q = [(m[1][0] - m[0][1]) / s, (m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, 0.25 * s];
  }
  return qNormalize(q);
}
/** 機體 z 軸與世界垂直方向的夾角（傾斜角，0～180°） */
export const tiltDeg = (q) => Math.acos(clamp(qRotate(q, [0, 0, 1])[2], -1, 1)) / DEG;
/** 歐拉角（滾轉、俯仰、偏航，度），只做顯示用 */
export function eulerDeg(q) {
  const [w, x, y, z] = q;
  const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
  const pitch = Math.asin(clamp(2 * (w * y - z * x), -1, 1));
  const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  return [roll / DEG, pitch / DEG, yaw / DEG];
}

// ---- 矩陣 ----
export const matVec = (m, v) => m.map((row) => row.reduce((sum, value, i) => sum + value * v[i], 0));
export const transpose = (m) => m[0].map((_, j) => m.map((row) => row[j]));
/** 高斯消去法求反矩陣（n×n）；奇異矩陣回傳 null */
export function invert(m) {
  const n = m.length;
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-10) return null;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    for (let j = 0; j < 2 * n; j++) a[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r][c];
      if (f !== 0) for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j];
    }
  }
  return a.map((row) => row.slice(n));
}
