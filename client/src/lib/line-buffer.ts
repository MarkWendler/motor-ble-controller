/** Far longer than any firmware line; more than this without a newline is noise. */
export const MAX_PENDING_LINE_CHARS = 512;

/** Reassembles complete lines from ~20-byte BLE notifications. */
export class LineBuffer {
  private pending = '';

  /** Add received text and return the non-empty lines it completed. */
  push(text: string): string[] {
    const parts = (this.pending + text).split(/\r?\n/);
    this.pending = parts.pop() ?? '';
    if (this.pending.length > MAX_PENDING_LINE_CHARS) {
      this.pending = '';
    }
    return parts.map((line) => line.trim()).filter((line) => line.length > 0);
  }

  reset(): void {
    this.pending = '';
  }
}
