import { describe, expect, it } from 'vitest';
import {
  BLE_SPP_CHUNK_LEN,
  writeBleCharacteristicChunked,
  type BleCharacteristicLike,
} from './ble-write';

const encode = (text: string) => new TextEncoder().encode(text);

/**
 * Stand-in for the SPP characteristic. Like Chrome, it rejects a write that
 * starts while another is in progress. `failOn` makes one payload fail.
 */
function fakeCharacteristic(failOn?: string) {
  const written: string[] = [];
  let busy = false;

  const write = async (value: BufferSource) => {
    if (busy) throw new Error('GATT operation already in progress.');
    busy = true;
    await new Promise((resolve) => setTimeout(resolve, 1));
    busy = false;
    const text = new TextDecoder().decode(value);
    if (text === failOn) throw new Error('GATT operation failed for unknown reason.');
    written.push(text);
  };

  const characteristic: BleCharacteristicLike = {
    properties: { writeWithoutResponse: true },
    writeValue: write,
    writeValueWithoutResponse: write,
  };
  return { characteristic, written };
}

describe('writeBleCharacteristicChunked', () => {
  it('sends commands issued together one after another, in order', async () => {
    const { characteristic, written } = fakeCharacteristic();

    await Promise.all(
      ['M250\n', 'M0\n', 'F\n'].map((command) =>
        writeBleCharacteristicChunked(characteristic, encode(command))
      )
    );

    expect(written).toEqual(['M250\n', 'M0\n', 'F\n']);
  });

  it('finishes a multi-chunk command before starting the next one', async () => {
    const { characteristic, written } = fakeCharacteristic();
    const long = 'wifi connect my-network my-password\n';

    await Promise.all([
      writeBleCharacteristicChunked(characteristic, encode(long)),
      writeBleCharacteristicChunked(characteristic, encode('M0\n')),
    ]);

    expect(written).toEqual([
      long.slice(0, BLE_SPP_CHUNK_LEN),
      long.slice(BLE_SPP_CHUNK_LEN),
      'M0\n',
    ]);
  });

  it('still sends the next command after one fails', async () => {
    const { characteristic, written } = fakeCharacteristic('M250\n');

    const results = await Promise.allSettled([
      writeBleCharacteristicChunked(characteristic, encode('M250\n')),
      writeBleCharacteristicChunked(characteristic, encode('M0\n')),
    ]);

    expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled']);
    expect(written).toEqual(['M0\n']);
  });

  it('ends a half-sent line before the next command, so Stop is not swallowed', async () => {
    const long = 'wifi connect my-network my-password\n';
    const { characteristic, written } = fakeCharacteristic(long.slice(BLE_SPP_CHUNK_LEN));

    await expect(writeBleCharacteristicChunked(characteristic, encode(long))).rejects.toThrow();
    await writeBleCharacteristicChunked(characteristic, encode('M0\n'));
    await writeBleCharacteristicChunked(characteristic, encode('M30\n'));

    expect(written).toEqual([long.slice(0, BLE_SPP_CHUNK_LEN), '\n', 'M0\n', 'M30\n']);
  });
});
