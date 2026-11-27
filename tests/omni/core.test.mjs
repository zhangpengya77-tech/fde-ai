// 全驅動飛行實驗室核心測試：node --test tests/omni/core.test.mjs
// 驗證推力分配、以及兩種機型實際飛出關卡動作（純物理模擬，不需要瀏覽器）
import test from "node:test";
import assert from "node:assert/strict";
import { DEG, norm, qRotate, sub, tiltDeg } from "../../live/omni/core/math.js";
import { allocate, allocationMatrix, makeAllocator, makeModel, makeState, step, G } from "../../live/omni/core/vehicle.js";
import { control, makeController, makePilot, presetTilt, updatePilot } from "../../live/omni/core/control.js";
import { makeMission, updateMission } from "../../live/omni/core/missions.js";

const DT = 1 / 400;

/** 模擬 seconds 秒；inputFn(t) 回傳搖桿輸入 */
function fly(kind, seconds, { start = [0, 0, 3], inputFn = () => ({}), setup = () => {}, onStep = () => {} } = {}) {
  const model = makeModel(kind);
  const ctrl = makeController(model);
  const state = makeState(start);
  state.landed = false;
  const pilot = makePilot(start);
  setup(pilot);
  for (let t = 0; t < seconds; t += DT) {
    updatePilot(pilot, inputFn(t), DT, model, state);
    const out = control(ctrl, state, pilot);
    step(model, state, out.thrusts, DT, out.tilts);
    onStep(state, t, model);
  }
  return { model, state, pilot };
}

test("全向傾轉四軸的分配矩陣滿秩（6×8），可產生任何方向的力", () => {
  const model = makeModel("omni");
  const alloc = makeAllocator(model);
  assert.equal(alloc.A[0].length, 8);
  const mg = model.mass * G;
  for (const force of [[0, 0, mg], [0, mg, 0], [mg, 0, 0], [0, 0, -mg]]) {
    const r = allocate(model, alloc, force, [0, 0, 0]);
    assert.equal(r.saturated, false, `力 ${force} 不應超出馬達能力`);
    r.achieved.slice(0, 3).forEach((v, i) => assert.ok(Math.abs(v - force[i]) < 1e-6));
  }
});

test("一般四軸只能沿機體 z 軸推，無法產生側向力", () => {
  const model = makeModel("quad");
  const A = allocationMatrix(model);
  assert.ok(A[0].every((v) => v === 0) && A[1].every((v) => v === 0));
});

test("兩種機型都能定點懸停", () => {
  for (const kind of ["quad", "omni"]) {
    const { state } = fly(kind, 4);
    assert.ok(norm(sub(state.p, [0, 0, 3])) < 0.1, `${kind} 懸停飄移 ${norm(sub(state.p, [0, 0, 3]))}`);
    assert.ok(tiltDeg(state.q) < 2);
  }
});

test("全驅動：側身 90° 懸停 5 秒，關卡成功", () => {
  const mission = makeMission("side90");
  const { state } = fly("omni", 9, {
    setup: (pilot) => { pilot.tiltQ = presetTilt("side"); },
    onStep: (s, t, model) => { if (t > 1.5) updateMission(mission, model, s, DT); },
  });
  assert.equal(mission.status, "success", mission.message);
  assert.ok(Math.abs(tiltDeg(state.q) - 90) < 5);
});

test("全驅動：原地 720° 翻滾，飄移在 1 公尺內", () => {
  const mission = makeMission("flip720");
  let maxDrift = 0;
  fly("omni", 8, {
    setup: (pilot) => { pilot.auto = { type: "roll", total: 720 * DEG, done: 0 }; },
    onStep: (s, t, model) => { updateMission(mission, model, s, DT); maxDrift = Math.max(maxDrift, norm(sub(s.p, [0, 0, 3]))); },
  });
  assert.equal(mission.status, "success", mission.message);
  assert.ok(maxDrift < 1, `最大飄移 ${maxDrift}`);
});

test("不傾斜平移：全驅動成功、一般四軸失敗", () => {
  const results = {};
  for (const kind of ["omni", "quad"]) {
    const mission = makeMission("noTilt");
    fly(kind, 14, {
      start: [0, 0, 2],
      inputFn: (t) => ({ fwd: t < 2.6 ? 1 : 0 }),
      onStep: (s, _t, model) => updateMission(mission, model, s, DT),
    });
    results[kind] = mission;
  }
  assert.equal(results.omni.status, "success", results.omni.message);
  assert.equal(results.quad.status, "failed", results.quad.message);
});

test("側身穿越窄縫：全驅動側身可過、水平姿態會撞", () => {
  for (const [side, expected] of [[true, "success"], [false, "failed"]]) {
    const mission = makeMission("slot");
    fly("omni", 8, {
      start: [0, 0, 2],
      setup: (pilot) => { if (side) pilot.tiltQ = presetTilt("side"); },
      inputFn: (t) => ({ fwd: t > 1.5 && t < 4.5 ? 0.8 : 0 }),
      onStep: (s, _t, model) => updateMission(mission, model, s, DT),
    });
    assert.equal(mission.status, expected, mission.message);
  }
});

test("一般四軸忽略姿態命令（姿態由位置控制決定）", () => {
  const { state } = fly("quad", 3, { inputFn: () => ({ roll: 1 }) });
  assert.ok(tiltDeg(state.q) < 2);
  assert.ok(qRotate(state.q, [0, 0, 1])[2] > 0.99);
});
