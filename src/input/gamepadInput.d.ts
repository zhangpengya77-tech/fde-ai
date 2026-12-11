/** 型別宣告：gamepadInput.js（USB 遙控器輸入轉接，v2） */
export type StickAxis = 'lv' | 'lh' | 'rv' | 'rh';
export type Channel = 'throttle' | 'yaw' | 'pitch' | 'roll';
export type StickMode = 'mode1' | 'mode2' | 'mode3';
export type ThrottleMode = 'center' | 'absolute';
export interface AxisCal { axisIndex: number; min: number; max: number; center: number; invert: boolean }
export interface DeviceCal { calibrated: boolean; calibratedAt?: number; sticks: Record<StickAxis, AxisCal> }
export interface GamepadSettings {
  version: 2;
  stickMode: StickMode;
  throttleMode: ThrottleMode;
  deadzone: number;
  devices: Record<string, DeviceCal>;
}
export interface PilotCommand { throttle: number; yaw: number; pitch: number; roll: number }
export interface XY { x: number; y: number }

export const MAP_KEY: 'fde_gamepad_map';
export const DEADZONE: number;
export const STICK_AXES: readonly StickAxis[];
export const STICK_LABELS: Record<StickAxis, string>;
export const CHANNELS: readonly Channel[];
export const CHANNEL_LABELS: Record<Channel, string>;
export const STICK_MODES: Record<StickMode, Record<StickAxis, Channel>>;
export const NEUTRAL: Readonly<PilotCommand>;
export const BIND_STEPS: { key: StickAxis; text: string; end: string }[];
export const CENTER_MS: number;

export function defaultDevice(): DeviceCal;
export function defaultSettings(): GamepadSettings;
export function loadSettings(storage?: Pick<Storage, 'getItem'> | null): GamepadSettings;
export function saveSettings(s: GamepadSettings, storage?: Pick<Storage, 'setItem'> | null): void;
export function channelsOf(device: DeviceCal, stickMode: StickMode): Record<Channel, AxisCal & { stick: StickAxis }>;
export function deviceFor(s: GamepadSettings, id: string): DeviceCal;
export function applyDeadzone(v: number, dz?: number): number;
export function normalizeAxis(raw: number, cal: AxisCal, centered?: boolean): number;
export function throttleStickOf(stickMode: StickMode): StickAxis;
export function readSticks(axes: readonly number[], device: DeviceCal, opts?: { stickMode?: StickMode; throttleMode?: ThrottleMode }): Record<StickAxis, number>;
export function throttleFrom(v: number, mode: ThrottleMode, dz?: number): number;
export function mapToCommand(axes: readonly number[], device: DeviceCal, opts?: { stickMode?: StickMode; throttleMode?: ThrottleMode; deadzone?: number }): PilotCommand;
export function commandToSticks(cmd: PilotCommand, stickMode?: StickMode): { l: XY; r: XY };

export class CalibrationWizard {
  phase: 'center' | 'bind' | 'range' | 'done';
  bindStep: number;
  baseline: number[];
  stuck: boolean[];
  bound: Partial<Record<StickAxis, { axisIndex: number; invert: boolean; center: number }>>;
  message: string;
  readonly done: boolean;
  readonly currentBind: { key: StickAxis; text: string; end: string } | null;
  progress(nowMs: number): number;
  strongest(axes: readonly number[]): { index: number; delta: number } | null;
  feed(axes: readonly number[], nowMs: number): 'wait' | 'hold' | 'bound' | 'next' | 'done';
  finishRange(nowMs: number): boolean;
  rangeOf(stick: StickAxis): { min: number; max: number } | null;
  result(): DeviceCal;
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
  settings: GamepadSettings;
  readonly supported: boolean;
  connected: boolean;
  id: string;
  index: number;
  axes: number[];
  buttons: number[];
  throttleArmed: boolean;
  onChange: ((ev: { type: 'connected' | 'disconnected'; id: string }) => void) | null;
  readonly device: DeviceCal;
  readonly calibrated: boolean;
  readonly usable: boolean;
  mapping: string;
  hasCalibration(id: string): boolean;
  start(): void;
  stop(): void;
  poll(): void;
  setOptions(patch: Partial<Pick<GamepadSettings, 'stickMode' | 'throttleMode' | 'deadzone'>>): void;
  setDevice(device: DeviceCal | null): void;
  setInvert(stick: StickAxis, invert: boolean): void;
  sticks(): Record<StickAxis, number>;
  read(): PilotCommand;
}
