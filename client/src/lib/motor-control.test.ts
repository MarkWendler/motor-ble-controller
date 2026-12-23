import { describe, expect, it } from 'vitest';
import { MODE_MISMATCH_MS, ModeTracker, parseSpeedInput, steadySpeed } from './motor-control';

const PRESETS = { low: 100, high: 250 };
const running = (speed: number) => ({ status: 'Running' as const, speed });
const stopped = { status: 'Stop' as const, speed: 0 };

describe('ModeTracker', () => {
  it('follows telemetry until a command is sent', () => {
    const tracker = new ModeTracker();

    expect(tracker.update(running(101), PRESETS).mode).toBe('low');
    expect(tracker.update(running(-248), PRESETS).mode).toBe('high');
    expect(tracker.update(running(170), PRESETS).mode).toBe('custom');
    expect(tracker.update(stopped, PRESETS).mode).toBe('stop');
  });

  it('keeps High selected while the speed ramps through other values', () => {
    const tracker = new ModeTracker();
    tracker.select('high', 250);

    const modes = [0, 50, 100, 180, 250, 238].map((speed) => tracker.update(running(speed), PRESETS).mode);

    expect(new Set(modes)).toEqual(new Set(['high']));
  });

  it('follows the board once it contradicts the command for long enough', () => {
    const tracker = new ModeTracker();
    tracker.select('high', 250);

    expect(tracker.update(stopped, PRESETS, 0).mode).toBe('high');
    expect(tracker.update(stopped, PRESETS, MODE_MISMATCH_MS - 1).mode).toBe('high');
    expect(tracker.update(stopped, PRESETS, MODE_MISMATCH_MS).mode).toBe('stop');
    expect(tracker.update(running(100), PRESETS, MODE_MISMATCH_MS + 1).mode).toBe('low');
  });

  it('starts the wait again when the board agrees in between', () => {
    const tracker = new ModeTracker();
    tracker.select('low', 100);

    tracker.update(stopped, PRESETS, 0);
    tracker.update(running(20), PRESETS, 2000);
    expect(tracker.update(stopped, PRESETS, MODE_MISMATCH_MS).mode).toBe('low');
  });

  it('forgets a failed command, but not a newer one', () => {
    const tracker = new ModeTracker();
    const first = tracker.select('high', 250);
    tracker.cancel(first);
    expect(tracker.update(running(100), PRESETS).mode).toBe('low');

    const older = tracker.select('low', 100);
    tracker.select('high', 250);
    tracker.cancel(older);
    expect(tracker.update(running(100), PRESETS).mode).toBe('high');
  });
});

describe('set speed', () => {
  it('is the last command, or a matching preset when nothing was sent', () => {
    const tracker = new ModeTracker();
    expect(tracker.update(running(-101), PRESETS).setSpeed).toBe(-100);
    expect(tracker.update(running(170), PRESETS).setSpeed).toBeNull();

    tracker.select('custom', 158);
    expect(tracker.update(running(156), PRESETS).setSpeed).toBe(158);
  });
});

describe('steadySpeed', () => {
  /** Readout after each reading, starting from standstill. */
  const show = (speeds: number[], setSpeed: number | null) => {
    let shown = 0;
    return speeds.map((speed) => (shown = steadySpeed(shown, running(speed), setSpeed)));
  };

  it('shows the set speed once the motor is within 3 rad/s of it', () => {
    expect(show([151, 156, 155, 161, 158.4], 158)).toEqual([151, 158, 158, 158, 158]);
    expect(show([-117.2], -120)).toEqual([-120]);
  });

  it('shows the measured speed when it is further away', () => {
    expect(show([158, 154.8, 153.1, 161.6], 158)).toEqual([158, 155, 153, 162]);
  });

  it('holds the shown value through small fluctuations when the set speed is unknown', () => {
    expect(show([170, 171.2, 168.9, 174], null)).toEqual([170, 170, 170, 174]);
  });

  it('shows a stop at once, even with a low set speed', () => {
    expect(steadySpeed(2, running(0), 2)).toBe(0);
    expect(steadySpeed(2, stopped, 2)).toBe(0);
  });
});

describe('parseSpeedInput', () => {
  it('accepts whole numbers', () => {
    expect(['100', ' -150 ', '0'].map(parseSpeedInput)).toEqual([100, -150, 0]);
  });

  it('refuses anything else instead of guessing', () => {
    expect(['', '  ', '99.9', '12abc', '-'].map(parseSpeedInput)).toEqual(Array(5).fill(null));
  });
});
