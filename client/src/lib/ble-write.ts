export interface BleCharacteristicLike {
  properties?: {
    read?: boolean;
    write?: boolean;
    writeWithoutResponse?: boolean;
    notify?: boolean;
  };
  writeValue(value: BufferSource): Promise<void>;
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
}

export type BleWriteMode = 'withResponse' | 'withoutResponse';

/** Match Si917 SPP notify/write chunk size (default ATT MTU 23 → 20 byte payload). */
export const BLE_SPP_CHUNK_LEN = 20;

function toUint8Array(data: BufferSource): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/**
 * Write to a BLE characteristic using the mode the device supports.
 * SPP/UART characteristics often only accept write-without-response;
 * using writeValue() on those fails on Linux with "GATT operation failed".
 */
export async function writeBleCharacteristic(
  characteristic: BleCharacteristicLike,
  data: BufferSource
): Promise<BleWriteMode> {
  const canWriteWithoutResponse =
    characteristic.properties?.writeWithoutResponse !== false &&
    typeof characteristic.writeValueWithoutResponse === 'function';
  const canWriteWithResponse = characteristic.properties?.write !== false;

  if (characteristic.properties?.writeWithoutResponse && canWriteWithoutResponse) {
    await characteristic.writeValueWithoutResponse!(data);
    return 'withoutResponse';
  }

  if (characteristic.properties?.write && canWriteWithResponse) {
    await characteristic.writeValue(data);
    return 'withResponse';
  }

  // Properties unavailable: try without-response first (typical for SPP on Linux)
  if (canWriteWithoutResponse) {
    try {
      await characteristic.writeValueWithoutResponse!(data);
      return 'withoutResponse';
    } catch {
      // Fall back to write with response
    }
  }

  await characteristic.writeValue(data);
  return 'withResponse';
}

/** Last queued write per characteristic, so a command never starts inside another one. */
const pendingWrites = new WeakMap<BleCharacteristicLike, Promise<BleWriteMode>>();

/** Characteristics whose last command failed part-way, leaving half a line on the board. */
const unfinishedLines = new WeakSet<BleCharacteristicLike>();

/**
 * Write a full SPP payload in ≤20-byte chunks. Firmware reassembles until '\\n',
 * so long commands like `wifi connect <ssid> <psk>` must be split or the GATT
 * write is rejected / truncated at the default ATT MTU.
 *
 * Calls on the same characteristic run one at a time, in order. A failed write
 * rejects for its own caller only and does not block the next one.
 */
export function writeBleCharacteristicChunked(
  characteristic: BleCharacteristicLike,
  data: BufferSource,
  chunkLen = BLE_SPP_CHUNK_LEN
): Promise<BleWriteMode> {
  const writeNow = () => writeChunks(characteristic, data, chunkLen);
  const previous = pendingWrites.get(characteristic);
  const write = previous ? previous.then(writeNow, writeNow) : writeNow();
  pendingWrites.set(characteristic, write);
  return write;
}

async function writeChunks(
  characteristic: BleCharacteristicLike,
  data: BufferSource,
  chunkLen: number
): Promise<BleWriteMode> {
  const bytes = toUint8Array(data);
  if (bytes.length === 0) {
    return 'withoutResponse';
  }
  if (unfinishedLines.has(characteristic)) {
    /* End the leftover half line first, or it would swallow this command (even Stop). */
    await writeBleCharacteristic(characteristic, new TextEncoder().encode('\n'));
    unfinishedLines.delete(characteristic);
  }
  if (bytes.length <= chunkLen) {
    return writeBleCharacteristic(characteristic, bytes);
  }

  let mode: BleWriteMode = 'withoutResponse';
  try {
    for (let offset = 0; offset < bytes.length; offset += chunkLen) {
      const end = Math.min(offset + chunkLen, bytes.length);
      mode = await writeBleCharacteristic(characteristic, bytes.slice(offset, end));
      if (end < bytes.length) {
        await new Promise((r) => setTimeout(r, 15));
      }
    }
  } catch (err) {
    unfinishedLines.add(characteristic);
    throw err;
  }
  return mode;
}

export function describeCharacteristicProperties(
  characteristic: BleCharacteristicLike
): string {
  const props = characteristic.properties;
  if (!props) return 'properties unknown';

  const enabled = Object.entries(props)
    .filter(([, value]) => value)
    .map(([key]) => key);

  return enabled.length > 0 ? enabled.join(', ') : 'none';
}
