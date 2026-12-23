import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatWifiConnectCmd, redactWifiCommand, wifiCredentialError } from './wifi-connect-cmd';
import { loadStoredWifiNetworks, saveWifiNetwork } from './wifi-credentials';
import { parseWifiStatusLine } from './wifi-status';
import { WifiHttpTransport } from './wifi-transport';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('wifi connect command', () => {
  it('leaves ordinary credentials exactly as before', () => {
    expect(formatWifiConnectCmd('MyAP', 'p"a\\ss')).toBe('wifi connect MyAP p"a\\ss');
  });

  it('quotes both arguments when either contains a space', () => {
    expect(formatWifiConnectCmd('My AP', 'secret')).toBe('wifi connect "My AP" "secret"');
    expect(formatWifiConnectCmd('MyAP', 'a "b" \\c')).toBe('wifi connect "MyAP" "a \\"b\\" \\\\c"');
  });

  it('refuses line breaks, which would start a second command', () => {
    expect(wifiCredentialError('MyAP', 'secret\nM300')).toMatch(/line breaks/);
    expect(wifiCredentialError('My\rAP', 'secret')).toMatch(/line breaks/);
  });

  it('checks the length in bytes, as the firmware does', () => {
    expect(wifiCredentialError('a'.repeat(32), 'b'.repeat(64))).toBeNull();
    expect(wifiCredentialError('é'.repeat(17), '')).toMatch(/SSID is too long/);
    expect(wifiCredentialError('MyAP', 'b'.repeat(65))).toMatch(/Password is too long/);
  });

  it('hides credentials from the debug console, and nothing else', () => {
    expect(redactWifiCommand('wifi connect MyAP secret')).not.toMatch(/MyAP|secret/);
    expect(redactWifiCommand('wifi connect')).toBe('wifi connect');
    expect(redactWifiCommand('M100')).toBe('M100');
  });
});

describe('parseWifiStatusLine', () => {
  it('reads network names with spaces, quoted or not', () => {
    const expected = { state: 'up', ip: '192.168.1.10', ssid: 'My home AP' };

    expect(parseWifiStatusLine('WIFI: UP ip=192.168.1.10 ssid=My home AP')).toEqual(expected);
    expect(parseWifiStatusLine('WIFI: UP ip=192.168.1.10 ssid="My home AP"')).toEqual(expected);
  });

  it('finds a reply that cut off a telemetry frame', () => {
    expect(parseWifiStatusLine('Motor: Running  SpeWIFI: JOINING ssid=MyAP')).toEqual({
      state: 'joining',
      ssid: 'MyAP',
    });
  });

  it('does not accept a cut-off IP address', () => {
    expect(parseWifiStatusLine('WIFI: UP ip=192.168.1')?.state).toBe('joining');
    expect(parseWifiStatusLine('WIFI: UP ip=192.168.1.')?.state).toBe('joining');
  });
});

describe('stored networks', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    });
  });

  it('erases passwords saved by earlier versions', () => {
    store.set('pm.wifi.networks', JSON.stringify([{ ssid: 'MyAP', password: 'secret' }]));

    expect(loadStoredWifiNetworks()).toEqual([{ ssid: 'MyAP' }]);
    expect(Array.from(store.values()).join()).not.toContain('secret');
  });

  it('keeps names only, most recent first', () => {
    saveWifiNetwork('First');
    saveWifiNetwork('Second');
    saveWifiNetwork('First');

    expect(loadStoredWifiNetworks()).toEqual([{ ssid: 'First' }, { ssid: 'Second' }]);
  });
});

describe('WifiHttpTransport', () => {
  const page = (protocol: string) => ({
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (id: number) => clearTimeout(id),
    location: { protocol },
  });
  const reply = (text: string) => ({ ok: true, status: 200, text: async () => text });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', page('http:'));
  });

  it('keeps a single polling loop when paused and resumed during a request', async () => {
    const pending: Array<(text: string) => void> = [];
    const fetchMock = vi.fn(
      () => new Promise((resolve) => pending.push((text) => resolve(reply(text))))
    );
    vi.stubGlobal('fetch', fetchMock);
    const received: string[] = [];
    const wifi = new WifiHttpTransport('192.168.1.10');

    wifi.start((chunk) => received.push(chunk));
    wifi.pause();
    wifi.resume();
    wifi.resume();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    pending[0]('old');
    pending[1]('new');
    await vi.advanceTimersByTimeAsync(400);

    expect(received).toEqual(['new\n']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    wifi.pause();
  });

  it('keeps polling after a failed command, and reports the link lost only when polls fail', async () => {
    let online = true;
    vi.stubGlobal('fetch', async (url: string) => {
      if (!online || url.includes('/cmd')) throw new TypeError('Failed to fetch');
      return reply('Motor: Stop');
    });
    const onData = vi.fn();
    const onLost = vi.fn();
    const wifi = new WifiHttpTransport('192.168.1.10');
    wifi.start(onData, onLost);

    await expect(wifi.send('M0')).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(5000);
    expect(onLost).not.toHaveBeenCalled();
    expect(onData.mock.calls.length).toBeGreaterThan(5);

    online = false;
    await vi.advanceTimersByTimeAsync(10000);
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['https:', /opened over HTTPS/],
    ['http:', /same LAN/],
  ])('explains an unreachable board on an %s page', async (protocol, message) => {
    vi.stubGlobal('window', page(protocol));
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });

    const result = expect(WifiHttpTransport.probe('192.168.1.10')).rejects.toThrow(message);
    await vi.advanceTimersByTimeAsync(5000);
    await result;
  });
});
