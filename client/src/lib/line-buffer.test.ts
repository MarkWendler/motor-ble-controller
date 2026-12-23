import { describe, expect, it } from 'vitest';
import { LineBuffer, MAX_PENDING_LINE_CHARS } from './line-buffer';

describe('LineBuffer', () => {
  it('returns a line only once its ending has arrived', () => {
    const lines = new LineBuffer();

    expect(lines.push('WIFI: UP ip=192.1')).toEqual([]);
    expect(lines.push('68.1.10\r\n\nMotor: ')).toEqual(['WIFI: UP ip=192.168.1.10']);
    expect(lines.push('Stop\n')).toEqual(['Motor: Stop']);
  });

  it('does not grow without limit when no line ending ever arrives', () => {
    const lines = new LineBuffer();
    lines.push('x'.repeat(MAX_PENDING_LINE_CHARS + 1));

    expect(lines.push('WIFI: DOWN\n')).toEqual(['WIFI: DOWN']);
  });
});
