import type { BleProfile } from './ble-profiles';
import type { MotorTelemetry } from './telemetry-parser';

export type MotorPresetMode = 'low' | 'high';
export type MotorMode = 'stop' | MotorPresetMode | 'custom';

type MotorReading = Pick<MotorTelemetry, 'status' | 'speed'>;

const MOTOR_PRESET_MODES: MotorPresetMode[] = ['low', 'high'];

/** How close reported speed must be to a preset for that button to light up. */
const MOTOR_PRESET_MATCH_RAD_S = 5;

/** How long the board may contradict the last command before the buttons follow the board. */
export const MODE_MISMATCH_MS = 3000;

/** Reported speed may wander this far before the readout follows it. */
export const SPEED_DISPLAY_TOLERANCE_RAD_S = 3;

/** Best guess of the mode from telemetry alone, for a motor this page did not start. */
function observedMode(reading: MotorReading, presetRadS: BleProfile['presetRadS']): MotorMode {
  const absSpeed = Math.abs(reading.speed);
  if (reading.status === 'Stop' || absSpeed < 1) {
    return 'stop';
  }
  return (
    MOTOR_PRESET_MODES.find(
      (mode) => Math.abs(absSpeed - presetRadS[mode]) <= MOTOR_PRESET_MATCH_RAD_S
    ) ?? 'custom'
  );
}

/**
 * Decides which control button is highlighted.
 *
 * The last command wins while the board agrees on running versus stopped, so
 * the highlight does not jump around while the speed ramps or sags. Telemetry
 * takes over when nothing was sent yet, or when the board keeps disagreeing
 * (fault, auto-shutoff, or a command from another interface).
 */
export class ModeTracker {
  private commanded: { mode: MotorMode } | null = null;
  private mismatchSince: number | null = null;

  /** Record a command. Pass the returned handle to cancel() if the send fails. */
  select(mode: MotorMode): object {
    this.commanded = { mode };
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
  ): MotorMode {
    if (this.commanded) {
      const { mode } = this.commanded;
      if ((reading.status === 'Running') === (mode !== 'stop')) {
        this.mismatchSince = null;
        return mode;
      }
      this.mismatchSince ??= now;
      if (now - this.mismatchSince < MODE_MISMATCH_MS) {
        return mode;
      }
      this.reset();
    }
    return observedMode(reading, presetRadS);
  }
}

/** Next value for the speed readout: whole rad/s, held while the speed only fluctuates. */
export function steadySpeed(shown: number, reading: MotorReading): number {
  const settled =
    reading.status === 'Running' &&
    reading.speed !== 0 &&
    Math.abs(reading.speed - shown) < SPEED_DISPLAY_TOLERANCE_RAD_S;
  return settled ? shown : Math.round(reading.speed);
}

/** Whole rad/s from the custom speed field, or null. Decimals are refused, not cut off. */
export function parseSpeedInput(text: string): number | null {
  const trimmed = text.trim();
  const speed = Number(trimmed);
  return trimmed !== '' && Number.isInteger(speed) ? speed : null;
}
