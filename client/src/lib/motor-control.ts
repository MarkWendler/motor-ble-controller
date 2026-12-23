import type { BleProfile } from './ble-profiles';
import type { MotorTelemetry } from './telemetry-parser';

export type MotorPresetMode = 'low' | 'high';
export type MotorMode = 'stop' | MotorPresetMode | 'custom';

type MotorReading = Pick<MotorTelemetry, 'status' | 'speed'>;

/** The active control and its speed in rad/s, or null when the set speed is unknown. */
export type MotorSelection = { mode: MotorMode; setSpeed: number | null };

const MOTOR_PRESET_MODES: MotorPresetMode[] = ['low', 'high'];

/** How close reported speed must be to a preset for that button to light up. */
const MOTOR_PRESET_MATCH_RAD_S = 5;

/** How long the board may contradict the last command before the buttons follow the board. */
export const MODE_MISMATCH_MS = 3000;

/** Within this distance of the set speed, the readout shows the set speed itself. */
export const SPEED_DISPLAY_TOLERANCE_RAD_S = 3;

/** Best guess of mode and set speed from telemetry alone, for a motor this page did not start. */
function observe(reading: MotorReading, presetRadS: BleProfile['presetRadS']): MotorSelection {
  const absSpeed = Math.abs(reading.speed);
  if (reading.status === 'Stop' || absSpeed < 1) {
    return { mode: 'stop', setSpeed: 0 };
  }
  const preset = MOTOR_PRESET_MODES.find(
    (mode) => Math.abs(absSpeed - presetRadS[mode]) <= MOTOR_PRESET_MATCH_RAD_S
  );
  return preset
    ? { mode: preset, setSpeed: Math.sign(reading.speed) * presetRadS[preset] }
    : { mode: 'custom', setSpeed: null };
}

/**
 * Decides which control button is highlighted, and which speed counts as set.
 *
 * The last command wins while the board agrees on running versus stopped, so
 * the highlight does not jump around while the speed ramps or sags. Telemetry
 * takes over when nothing was sent yet, or when the board keeps disagreeing
 * (fault, auto-shutoff, or a command from another interface).
 */
export class ModeTracker {
  private commanded: MotorSelection | null = null;
  private mismatchSince: number | null = null;

  /** Record a command. Pass the returned handle to cancel() if the send fails. */
  select(mode: MotorMode, setSpeed: number): object {
    this.commanded = { mode, setSpeed };
    this.mismatchSince = null;
    return this.commanded;
  }

  /** Forget a command that never reached the board, unless a newer one replaced it. */
  cancel(command: object): void {
    if (this.commanded === command) {
      this.reset();
    }
  }

  reset(): void {
    this.commanded = null;
    this.mismatchSince = null;
  }

  update(
    reading: MotorReading,
    presetRadS: BleProfile['presetRadS'],
    now = Date.now()
  ): MotorSelection {
    if (this.commanded) {
      const { commanded } = this;
      if ((reading.status === 'Running') === (commanded.mode !== 'stop')) {
        this.mismatchSince = null;
        return commanded;
      }
      this.mismatchSince ??= now;
      if (now - this.mismatchSince < MODE_MISMATCH_MS) {
        return commanded;
      }
      this.reset();
    }
    return observe(reading, presetRadS);
  }
}

/**
 * Next value for the speed readout, in whole rad/s. Shows the set speed while the
 * reading is close to it, and the measured speed otherwise. When the set speed is
 * unknown, the shown value is held while the reading only fluctuates around it.
 */
export function steadySpeed(
  shown: number,
  reading: MotorReading,
  setSpeed: number | null
): number {
  const reference = setSpeed ?? shown;
  const settled =
    reading.status === 'Running' &&
    reading.speed !== 0 &&
    Math.abs(reading.speed - reference) <= SPEED_DISPLAY_TOLERANCE_RAD_S;
  return settled ? reference : Math.round(reading.speed);
}

/** Whole rad/s from the custom speed field, or null. Decimals are refused, not cut off. */
export function parseSpeedInput(text: string): number | null {
  const trimmed = text.trim();
  const speed = Number(trimmed);
  return trimmed !== '' && Number.isInteger(speed) ? speed : null;
}
