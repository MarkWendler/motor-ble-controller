import { describe, expect, it } from 'vitest';
import {
  ANOMALY_BLOCKED_SCORE,
  ANOMALY_SLOWED_SCORE,
  TelemetryStreamParser,
  isAnomalyDetectionActive,
  parseTelemetry,
  percentToAnomalyState,
} from './telemetry-parser';

describe('percentage frames', () => {
  it('keeps the numeric anomaly score the firmware reports', () => {
    const frame = parseTelemetry('Motor: Running  Speed: 29.81 Anomaly: 72%');

    expect(frame?.anomalyScore).toBe(72);
    expect(frame?.anomaly).toBe('SLOWED');
  });

  it('keeps a zero score rather than treating it as absent', () => {
    const frame = parseTelemetry('Motor: Running  Speed: 30.00 Anomaly: 0%');

    expect(frame?.anomalyScore).toBe(0);
    expect(frame?.anomaly).toBe('NORMAL');
  });

  it('reads the score from frames that also carry a detection mode', () => {
    const frame = parseTelemetry('Motor: Running  Speed: 49.50 Anomaly: 95% mode: audio');

    expect(frame?.anomalyScore).toBe(95);
    expect(frame?.anomaly).toBe('BLOCKED');
  });

  it('rejects a score outside 0-100', () => {
    expect(parseTelemetry('Motor: Running  Speed: 30.00 Anomaly: 140%')).toBeNull();
  });
});

describe('three-state frames', () => {
  it('reports no score, because the format carries no number', () => {
    const frame = parseTelemetry('Motor: Running  Speed: 50.00 Anomaly: BLOCKED');

    expect(frame?.anomaly).toBe('BLOCKED');
    expect(frame?.anomalyScore).toBeNull();
  });
});

describe('percentToAnomalyState', () => {
  it('maps each band at its boundary', () => {
    expect(percentToAnomalyState(ANOMALY_SLOWED_SCORE - 1)).toBe('NORMAL');
    expect(percentToAnomalyState(ANOMALY_SLOWED_SCORE)).toBe('SLOWED');
    expect(percentToAnomalyState(ANOMALY_BLOCKED_SCORE - 1)).toBe('SLOWED');
    expect(percentToAnomalyState(ANOMALY_BLOCKED_SCORE)).toBe('BLOCKED');
  });
});

describe('detection mode', () => {
  it('reads the mode from a percentage frame', () => {
    expect(parseTelemetry('Motor: Running  Speed: 30.00 Anomaly: 12% mode: imu')?.detectionMode)
      .toBe('imu');
    expect(parseTelemetry('Motor: Running  Speed: 30.00 Anomaly: 12% mode: audio')?.detectionMode)
      .toBe('audio');
  });

  it('reads the mode from a three-state frame', () => {
    expect(parseTelemetry('Motor: Running  Speed: 30.00 Anomaly: NORMAL mode: audio')?.detectionMode)
      .toBe('audio');
  });

  it('reports no mode when the frame omits the suffix', () => {
    expect(parseTelemetry('Motor: Running  Speed: 30.00 Anomaly: 12%')?.detectionMode).toBeNull();
  });

  it('treats scoring as active unless the board is on audio', () => {
    expect(isAnomalyDetectionActive('imu')).toBe(true);
    expect(isAnomalyDetectionActive('audio')).toBe(false);
    // Firmware that never names a mode only ever scores IMU.
    expect(isAnomalyDetectionActive(null)).toBe(true);
  });
});

describe('raw frame text', () => {
  it('keeps the percentage and mode exactly as received', () => {
    const line = 'Motor: Running  Speed: 29.81 Anomaly: 72% mode: audio';

    expect(parseTelemetry(line)?.raw).toBe(line);
  });

  it('keeps the raw text of a frame reassembled from chunks', () => {
    const parser = new TelemetryStreamParser();
    parser.feed('Motor: Running  Speed: 30.00 Anom');
    const frames = parser.feed('aly: 64% mode: imu\n');

    expect(frames[0].raw).toBe('Motor: Running  Speed: 30.00 Anomaly: 64% mode: imu');
  });
});

describe('TelemetryStreamParser', () => {
  it('recovers the score from notifications split mid-frame', () => {
    const parser = new TelemetryStreamParser();

    expect(parser.feed('Motor: Running  Speed: 30.')).toEqual([]);
    const frames = parser.feed('12 Anomaly: 55%\n');

    expect(frames).toHaveLength(1);
    expect(frames[0].anomalyScore).toBe(55);
    expect(frames[0].speed).toBeCloseTo(30.12);
  });

  it('handles a board that switches between the two formats', () => {
    const parser = new TelemetryStreamParser();
    const frames = [
      ...parser.feed('Motor: Running  Speed: 30.00 Anomaly: 12%\n'),
      ...parser.feed('Motor: Running  Speed: 50.00 Anomaly: SLOWED\n'),
    ];

    expect(frames.map((frame) => frame.anomalyScore)).toEqual([12, null]);
  });

  it('keeps frames in the order they arrived when one chunk mixes the formats', () => {
    const frames = new TelemetryStreamParser().feed(
      'Motor: Running  Speed: 30.00 Anomaly: 12%\n' +
        'Motor: Running  Speed: 40.00 Anomaly: NORMAL\n' +
        'Motor: Running  Speed: 50.00 Anomaly: 20%\n'
    );

    expect(frames.map((frame) => frame.speed)).toEqual([30, 40, 50]);
  });

  it('waits for a mode suffix that arrives in a later chunk', () => {
    const parser = new TelemetryStreamParser();

    expect(parser.feed('Motor: Running  Speed: 30.00 Anomaly: 12%')).toEqual([]);
    expect(parser.feed(' mode: au')).toEqual([]);
    expect(parser.feed('dio\n').map((frame) => frame.detectionMode)).toEqual(['audio']);
  });

  it('releases a frame that lost its line ending once the next one starts', () => {
    const parser = new TelemetryStreamParser();
    parser.feed('Motor: Running  Speed: 30.00 Anomaly: NORMAL');

    expect(parser.feed('Motor: Running  Spe').map((frame) => frame.speed)).toEqual([30]);
    expect(parser.feed('ed: 31.00 Anomaly: NORMAL\n').map((frame) => frame.speed)).toEqual([31]);
  });

  it('skips a frame that was cut off by another message', () => {
    const frames = new TelemetryStreamParser().feed(
      'Motor: Running  SpeWIFI: DOWN\nMotor: Stop  Speed: 0.00 Anomaly: NORMAL\n'
    );

    expect(frames.map((frame) => frame.status)).toEqual(['Stop']);
  });
});

describe('tolerant reading', () => {
  it('accepts any letter case and reports the usual spelling', () => {
    const [frame] = new TelemetryStreamParser().feed('motor: RUNNING  speed: 30.00 anomaly: slowed\n');

    expect(frame).toMatchObject({ status: 'Running', anomaly: 'SLOWED' });
  });

  it('accepts overshoot above the 300 rad/s setpoint limit, but not nonsense', () => {
    expect(parseTelemetry('Motor: Running  Speed: -312.40 Anomaly: NORMAL')?.speed).toBe(-312.4);
    expect(parseTelemetry('Motor: Running  Speed: 3000.00 Anomaly: NORMAL')).toBeNull();
  });
});
