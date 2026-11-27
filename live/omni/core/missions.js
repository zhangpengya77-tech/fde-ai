// FDE 全驅動飛行實驗室｜挑戰關卡（純邏輯，每幀呼叫 update，回傳進度與結果）
//
// 1. flip720：原地連續翻滾 720°，全程離起點不超過 1 公尺
// 2. side90：側身 90° 懸停 5 秒，飄移不超過 0.5 公尺
// 3. slot：側身穿過 0.36 公尺寬的直立窄縫（機身展開約 0.76 公尺，水平時一定撞）
// 4. noTilt：平移 10 公尺到目標點，全程傾角不超過 5°（一般四軸做不到：它必須傾斜才能平移）
import { DEG, norm, qRotate, sub, tiltDeg } from "./math.js";
import { halfWidthAlong } from "./vehicle.js";

export const MISSIONS = [
  { id: "flip720", title: "原地 720° 翻滾", goal: "連續翻滾兩圈，全程離起點 1 公尺內", start: [0, 0, 3] },
  { id: "side90", title: "側身 90° 懸停", goal: "機身側轉 90°（±12°）並停住 5 秒，飄移 0.5 公尺內", start: [0, 0, 3] },
  { id: "slot", title: "側身穿越窄縫", goal: "穿過前方 0.36 公尺寬的直立窄縫（在 x = 8 公尺）", start: [0, 0, 2], gate: { x: 8, width: 0.36, zMin: 1, zMax: 3, frame: 2.4 } },
  { id: "noTilt", title: "不傾斜平移", goal: "飛到 10 公尺外的目標點，全程傾角不超過 5°", start: [0, 0, 2], target: [10, 0, 2] },
];

export function makeMission(id) {
  const def = MISSIONS.find((item) => item.id === id);
  return { def, status: "running", progress: 0, message: def.goal, time: 0, anchor: [...def.start], hold: 0, rotation: 0, maxTilt: 0, prevX: def.start[0] };
}

/** 每幀更新關卡；status：running／success／failed */
export function updateMission(mission, model, state, dt) {
  if (mission.status !== "running") return mission;
  mission.time += dt;
  const def = mission.def;
  const drift = norm(sub(state.p, mission.anchor));
  if (state.crashed) return finish(mission, "failed", "落地太猛，墜機了。");

  if (def.id === "flip720") {
    mission.rotation += norm(state.w) * dt;
    mission.progress = Math.min(1, mission.rotation / (720 * DEG));
    if (drift > 1) return finish(mission, "failed", `翻滾時飄離起點 ${drift.toFixed(1)} 公尺（上限 1 公尺）。`);
    if (mission.rotation >= 720 * DEG && norm(state.w) < 0.5) return finish(mission, "success", `完成 720° 翻滾，最大飄移 ${drift.toFixed(2)} 公尺。`);
  } else if (def.id === "side90") {
    const roll = Math.acos(Math.max(-1, Math.min(1, qRotate(state.q, [0, 0, 1])[2]))) / DEG;   // 機體 z 軸與垂直方向夾角
    const ok = Math.abs(roll - 90) <= 12 && drift <= 0.5;
    mission.hold = ok ? mission.hold + dt : 0;
    mission.progress = Math.min(1, mission.hold / 5);
    mission.message = ok ? `保持中 ${mission.hold.toFixed(1)} / 5 秒` : `目前側傾 ${roll.toFixed(0)}°，飄移 ${drift.toFixed(2)} 公尺`;
    if (mission.hold >= 5) return finish(mission, "success", "側身 90° 穩定懸停 5 秒！");
  } else if (def.id === "slot") {
    const gate = def.gate;
    mission.progress = Math.max(0, Math.min(1, state.p[0] / gate.x));
    if (mission.prevX < gate.x && state.p[0] >= gate.x) {
      const half = halfWidthAlong(model, state.q, [0, 1, 0]);
      const inside = Math.abs(state.p[1]) + half <= gate.width / 2 && state.p[2] >= gate.zMin && state.p[2] <= gate.zMax;
      mission.prevX = state.p[0];
      if (!inside) return finish(mission, "failed", `撞到窄縫：機身左右半寬 ${half.toFixed(2)} 公尺，窄縫半寬只有 ${(gate.width / 2).toFixed(2)} 公尺。`);
      return finish(mission, "success", "成功側身穿過窄縫！");
    }
    mission.prevX = state.p[0];
  } else if (def.id === "noTilt") {
    const moving = norm(state.v) > 0.3;
    const tilt = tiltDeg(state.q);
    if (moving) mission.maxTilt = Math.max(mission.maxTilt, tilt);
    const left = norm(sub(def.target, state.p));
    mission.progress = Math.max(0, Math.min(1, 1 - left / 10));
    mission.message = `最大傾角 ${mission.maxTilt.toFixed(1)}°（上限 5°），距目標 ${left.toFixed(1)} 公尺`;
    if (mission.maxTilt > 5) return finish(mission, "failed", `平移時機身傾斜到 ${mission.maxTilt.toFixed(1)}°。一般四軸必須傾斜才能產生水平推力。`);
    if (left < 0.5 && norm(state.v) < 0.3) return finish(mission, "success", `到達目標，最大傾角只有 ${mission.maxTilt.toFixed(1)}°。`);
  }
  if (mission.time > 60) return finish(mission, "failed", "超過 60 秒。");
  return mission;
}

function finish(mission, status, message) {
  mission.status = status;
  mission.message = message;
  if (status === "success") mission.progress = 1;
  return mission;
}
