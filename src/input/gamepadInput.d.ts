/** 型別宣告：gamepadInput.js（USB 遙控器輸入轉接） */
export type StickAxis = 'lv' | 'lh' | 'rv' | 'rh';
export type StickMode = 'mode1' | 'mode2' | 'mode3';
export type ThrottleMode = 'center' | 'absolute';
export interface AxisCal { index: number; invert: boolean; min: number; max: number }
export interface GamepadMap {
  version: 1;
  calibrated: boolean;
  stickMode: StickMode;
  throttleMode: ThrottleMode;
  axes: Record<StickAxis, AxisCal>;
}
export interface PilotCommand { throttle: number; yaw: number; pitch: number; roll: number }

export const MAP_KEY: 'fde_gamepad_map';
export const DEADZONE: number;
export const STICK_AXES: readonly StickAxis[];
export const STICK_LABELS: Record<StickAxis, string>;
export const STICK_MODES: Record<StickMode, Record<StickAxis, keyof PilotCommand>>;
export const NEUTRAL: Readonly<PilotCommand>;
export const CALIBRATION_STEPS: { key: StickAxis; text: string; end: string }[];

export function defaultMap(): GamepadMap;
export function loadMap(storage?: Pick<Storage, 'getItem'> | null): GamepadMap;
export function saveMap(map: GamepadMap, storage?: Pick<Storage, 'setItem'> | null): void;
export function applyDeadzone(v: number, dz?: number): number;
export function normalizeAxis(raw: number, cal: AxisCal): number;
export function readSticks(axes: readonly number[], map: GamepadMap): Record<StickAxis, number>;
export function throttleFrom(v: number, mode: ThrottleMode, dz?: number): number;
export function mapToCommand(axes: readonly number[], map: GamepadMap, opts?: { stickMode?: StickMode; throttleMode?: ThrottleMode }): PilotCommand;
export function throttleStick(map: GamepadMap): StickAxis;

export class CalibrationWizard {
  step: number;
  result: Partial<Record<StickAxis, AxisCal>>;
  candidate: { index: number; range: number } | null;
  readonly done: boolean;
  readonly current: { key: StickAxis; text: string; end: string } | null;
  detect(): { index: number; range: number } | null;
  feed(axes: readonly number[], nowMs: number): 'wait' | 'hold' | 'next' | 'done';
  commit(axes: readonly number[]): boolean;
  apply(map: GamepadMap): GamepadMap;
}

interface PadLike { id: string; index: number; connected: boolean; axes: readonly number[]; buttons: readonly { value: number; pressed: boolean }[] }

export class GamepadInput {
  constructor(env?: {
    getPads?: () => (PadLike | null)[] | null;
    raf?: (cb: FrameRequestCallback) => number;
    caf?: (id: number) => void;
    target?: EventTarget | null;
    storage?: Storage | null;
  });
  map: GamepadMap;
  readonly supported: boolean;
  connected: boolean;
  id: string;
  index: number;
  axes: number[];
  buttons: number[];
  throttleArmed: boolean;
  onChange: ((ev: { type: 'connected' | 'disconnected' | 'update'; id: string }) => void) | null;
  start(): void;
  stop(): void;
  poll(): void;
  setMap(map: GamepadMap): void;
  read(): PilotCommand;
}
