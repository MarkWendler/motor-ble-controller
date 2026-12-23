/**
 * Telemetry Parser
 *
 * Parses telemetry messages from Silicon Labs motor control boards.
 *
 * Message format:
 * "Motor: <status>  Speed: <speed> Anomaly: <NORMAL|SLOWED|BLOCKED> [mode: <imu|audio>]\n"
 *
 * Firmware that reports a percentage ("Anomaly: 72%") is mapped to the same
 * three states, and the raw score is kept so the UI can show the meter. The
 * three-state format carries no number, so the score is null there.
 *
 * The optional `mode:` suffix names the sensor driving the edge model. Every
 * frame keeps its original text in `raw` so the debug console can show exactly
 * what the board sent rather than a re-rendered summary.
 *
 * BLE SPP notifies are often chunked (~20 bytes). Firmware may also abort a
 * multi-chunk send when a new command arrives, so the stream parser must
 * recover partial / interleaved fragments — not only clean newline lines.
 */

export type AnomalyState = 'NORMAL' | 'SLOWED' | 'BLOCKED';

/** Sensor the board is feeding the edge model, when it reports one. */
export type DetectionMode = 'imu' | 'audio';

export interface MotorTelemetry {
  status: 'Running' | 'Stop' | 'Error';
  speed: number; // rad/sec (signed from firmware; UI uses magnitude for RPM)
  rpm: number; // calculated from |speed|
  anomaly: AnomalyState;
  /** 0–100 confidence from the edge model, or null when firmware only reports a state. */
  anomalyScore: number | null;
  /** null when the frame carries no `mode:` suffix. */
  detectionMode: DetectionMode | null;
  /** The frame exactly as it arrived, for the debug console. */
  raw: string;
  timestamp: number;
}

/**
 * The anomaly model scores IMU data. In audio mode it is not running, so any
 * score in the frame is stale and must not be shown as a live reading.
 * A frame with no `mode:` suffix comes from firmware that only ever scores IMU.
 */
export function isAnomalyDetectionActive(mode: DetectionMode | null): boolean {
  return mode !== 'audio';
}

/** Telemetry frame with a discrete anomaly state (group 3) or a percentage (group 4). */
const TELEMETRY_FRAME_RE =
  /Motor:\s*(Running|Stop|Error)\s+Speed:\s*([-+]?\d+(?:\.\d+)?)\s+Anomaly:\s*(?:(NORMAL|SLOWED|BLOCKED)|(\d+)\s*%)(?:\s+mode:\s*(imu|audio))?/i;

/**
 * The same frame inside a stream. It counts only once its line has ended or the
 * next frame has begun, otherwise a `mode:` suffix still in flight would be lost.
 */
const TELEMETRY_STREAM_FRAME_RE = new RegExp(
  `${TELEMETRY_FRAME_RE.source}(?=[^\\n]*(?:\\n|Motor:))`,
  'gi'
);

/** Setpoints stop at 300 rad/s, but the measured speed can overshoot them. */
const MAX_REPORTED_SPEED_RAD_S = 400;

/** Score at or above which the fan counts as slowed, then as blocked. */
export const ANOMALY_SLOWED_SCORE = 40;
export const ANOMALY_BLOCKED_SCORE = 80;

export function percentToAnomalyState(percent: number): AnomalyState {
  if (percent >= ANOMALY_BLOCKED_SCORE) {
    return 'BLOCKED';
  }
  if (percent >= ANOMALY_SLOWED_SCORE) {
    return 'SLOWED';
  }
  return 'NORMAL';
}

function normalizeStatus(raw: string): MotorTelemetry['status'] {
  const lower = raw.toLowerCase();
  return lower === 'running' ? 'Running' : lower === 'stop' ? 'Stop' : 'Error';
}

function normalizeDetectionMode(raw: string | undefined): DetectionMode | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  return lower === 'imu' || lower === 'audio' ? lower : null;
}

/** RPM magnitude for a signed speed in rad/s. */
export function radSToRpm(speed: number): number {
  return (Math.abs(speed) * 60) / (2 * Math.PI);
}

function buildTelemetry(
  status: 'Running' | 'Stop' | 'Error',
  speed: number,
  anomaly: AnomalyState,
  anomalyScore: number | null,
  detectionMode: DetectionMode | null,
  raw: string
): MotorTelemetry | null {
  // Firmware reports signed rad/s; reject only out-of-range magnitudes.
  if (isNaN(speed) || Math.abs(speed) > MAX_REPORTED_SPEED_RAD_S) {
    console.warn('[Telemetry] Invalid speed:', speed);
    return null;
  }

  return {
    status,
    speed,
    rpm: radSToRpm(speed),
    anomaly,
    anomalyScore,
    detectionMode,
    raw,
    timestamp: Date.now(),
  };
}

/**
 * Parse telemetry message from firmware.
 */
export function parseTelemetry(message: string): MotorTelemetry | null {
  try {
    const line = message.trim();

    const match = line.match(TELEMETRY_FRAME_RE);
    if (!match) {
      console.warn('[Telemetry] Message does not match expected format:', line);
      return null;
    }

    const status = normalizeStatus(match[1]);
    const speed = parseFloat(match[2]);
    const detectionMode = normalizeDetectionMode(match[5]);
    if (match[3]) {
      const anomaly = match[3].toUpperCase() as AnomalyState;
      return buildTelemetry(status, speed, anomaly, null, detectionMode, line);
    }

    const anomalyPercentage = parseInt(match[4], 10);
    if (anomalyPercentage > 100) {
      console.warn('[Telemetry] Invalid anomaly percentage:', anomalyPercentage);
      return null;
    }
    return buildTelemetry(
      status,
      speed,
      percentToAnomalyState(anomalyPercentage),
      anomalyPercentage,
      detectionMode,
      line
    );
  } catch (error) {
    console.error('[Telemetry] Parse error:', error);
    return null;
  }
}

/**
 * Streaming telemetry parser for handling chunked Bluetooth notifications.
 */
export class TelemetryStreamParser {
  private buffer: string = '';

  feed(data: string | Uint8Array | DataView | ArrayBuffer): MotorTelemetry[] {
    const frames: MotorTelemetry[] = [];
    const str = decodeBlePayload(data).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    this.buffer += str;

    let lastEnd = 0;
    for (const match of Array.from(this.buffer.matchAll(TELEMETRY_STREAM_FRAME_RE))) {
      const telemetry = parseTelemetry(match[0]);
      if (telemetry) {
        frames.push(telemetry);
      }
      lastEnd = match.index! + match[0].length;
    }

    if (lastEnd > 0) {
      this.buffer = this.buffer.slice(lastEnd);
    }

    const motorIdx = this.buffer.search(/Motor:/i);
    if (motorIdx > 0) {
      this.buffer = this.buffer.slice(motorIdx);
    } else if (motorIdx < 0 && this.buffer.length > 64) {
      this.buffer = this.buffer.slice(-16);
    } else if (this.buffer.length > 512) {
      this.buffer = this.buffer.slice(-256);
    }

    return frames;
  }

  reset(): void {
    this.buffer = '';
  }

  getBuffer(): string {
    return this.buffer;
  }
}

function decodeBlePayload(data: string | Uint8Array | DataView | ArrayBuffer): string {
  if (typeof data === 'string') {
    return data;
  }
  if (data instanceof Uint8Array) {
    return new TextDecoder().decode(data);
  }
  if (data instanceof DataView) {
    return new TextDecoder().decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return new TextDecoder().decode(new Uint8Array(data));
}

export function createTestTelemetry(
  status: 'Running' | 'Stop' | 'Error' = 'Stop',
  speed: number = 0,
  anomaly: AnomalyState = 'NORMAL'
): string {
  return `Motor: ${status}  Speed: ${speed.toFixed(2)} Anomaly: ${anomaly}\n`;
}

export function isValidTelemetryFormat(message: string): boolean {
  return TELEMETRY_FRAME_RE.test(message);
}

export function anomalyLabel(anomaly: AnomalyState): string {
  switch (anomaly) {
    case 'SLOWED':
      return 'Slowed fan';
    case 'BLOCKED':
      return 'Blocked fan';
    default:
      return 'Normal operation';
  }
}
