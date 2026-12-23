import { describe, expect, it } from 'vitest';
import { MODE_MISMATCH_MS, ModeTracker, parseSpeedInput, steadySpeed } from './motor-control';

const PRESETS = { low: 100, high: 250 };
const running = (speed: number) => ({ status: 'Running' as const, speed });
const stopped = { status: 'Stop' as const, speed: 0 };

describe('ModeTracker', () => {
  it('follows telemetry until a command is sent', () => {
    const tracker = new ModeTracker();

    expect(tracker.update(running(101), PRESETS)).toBe('low');
    expect(tracker.update(running(-248), PRESETS)).toBe('high');
    expect(tracker.update(running(170), PRESETS)).toBe('custom');
    expect(tracker.update(stopped, PRESETS)).toBe('stop');
  });

  it('keeps High selected while the speed ramps through other values', () => {
    const tracker = new ModeTracker();
    tracker.select('high');

    const modes = [0, 50, 100, 180, 250, 238].map((speed) => tracker.update(running(speed), PRESETS));

    expect(new Set(modes)).toEqual(new Set(['high']));
  });

  it('follows the board once it contradicts the command for long enough', () => {
    const tracker = new ModeTracker();
    tracker.select('high');

    expect(tracker.update(stopped, PRESETS, 0)).toBe('high');
    expect(tracker.update(stopped, PRESETS, MODE_MISMATCH_MS - 1)).toBe('high');
    expect(tracker.update(stopped, PRESETS, MODE_MISMATCH_MS)).toBe('stop');
    expect(tracker.update(running(100), PRESETS, MODE_MISMATCH_MS + 1)).toBe('low');
  });

  it('starts the wait again when the board agrees in between', () => {
    const tracker = new ModeTracker();
    tracker.select('low');

    tracker.update(stopped, PRESETS, 0);
    tracker.update(running(20), PRESETS, 2000);
    expect(tracker.update(stopped, PRESETS, MODE_MISMATCH_MS)).toBe('low');
  });

  it('forgets a failed command, but not a newer one', () => {
    const tracker = new ModeTracker();
    const first = tracker.select('high');
    tracker.cancel(first);
    expect(tracker.update(running(100), PRESETS)).toBe('low');

    const older = tracker.select('low');
    tracker.select('high');
    tracker.cancel(older);
    expect(tracker.update(running(100), PRESETS)).toBe('high');
  });
});

describe('steadySpeed', () => {
  const show = (speeds: number[], from = 0) =>
    speeds.reduce<number[]>((shown, speed) => {
      shown.push(steadySpeed(shown.at(-1) ?? from, running(speed)));
      return shown;
    }, []);

  it('holds the shown value through small fluctuations', () => {
    expect(show([99.5, 98.8, 99.1, 101.9, 97.2], 99)).toEqual([99, 99, 99, 99, 99]);
  });

  it('follows a change of 3 rad/s or more, in both directions', () => {
    expect(show([102, 99, -100], 99)).toEqual([102, 99, -100]);
  });

  it('shows a stop at once, even from a low speed', () => {
    expect(steadySpeed(2, running(0))).toBe(0);
    expect(steadySpeed(2, stopped)).toBe(0);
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
