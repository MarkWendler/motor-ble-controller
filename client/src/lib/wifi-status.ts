export type WifiDeviceStatus =
  | { state: 'down'; stored?: boolean; err?: string }
  | { state: 'joining'; ssid?: string }
  | { state: 'up'; ip: string; ssid?: string };

/** SSID is the last field on a status line and may contain spaces, quoted or not. */
function parseSsidField(line: string): string | undefined {
  const quoted = line.match(/\bssid="((?:\\.|[^"\\])*)"/)?.[1];
  if (quoted !== undefined) {
    return quoted.replace(/\\([\\"])/g, '$1');
  }
  return line.match(/\bssid=(.*)$/)?.[1].trim() || undefined;
}

/**
 * Parse firmware WIFI: status lines from BLE notify / HTTP /status.
 * Examples:
 *   WIFI: DOWN
 *   WIFI: DOWN stored=1 err=0x...
 *   WIFI: JOINING ssid=MyAP
 *   WIFI: UP ip=192.168.1.10 ssid=MyAP
 *   WIFI: UP ip=192.168.1.10 ssid=My home AP
 */
export function parseWifiStatusLine(text: string): WifiDeviceStatus | null {
  /* A reply can interrupt a telemetry frame mid-line; skip the abandoned fragment. */
  const line = text.trim().replace(/^Motor:.*?(?=WIFI:)/i, '');
  if (!line.startsWith('WIFI:')) return null;

  if (/\bUP\b/.test(line)) {
    /* Require all four octets: a cut-off reply must not yield a wrong address. */
    const ip = line.match(/\bip=(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])/)?.[1] ?? '';
    const ssid = parseSsidField(line);
    /* Require a real IPv4 — empty/0.0.0.0 is not usable for HTTP telemetry. */
    if (!ip || ip === '0.0.0.0') {
      return { state: 'joining', ssid };
    }
    return { state: 'up', ip, ssid };
  }
  if (/\bJOINING\b/.test(line) || /\bDISCONNECTING\b/.test(line)) {
    return { state: 'joining', ssid: parseSsidField(line) };
  }
  if (/\bDOWN\b/.test(line) || /\bERR\b/.test(line)) {
    return {
      state: 'down',
      stored: /stored=1/.test(line),
      err: line.match(/err=(\S+)/)?.[1] ?? (/\bERR\b/.test(line) ? line.slice(6).trim() : undefined),
    };
  }
  /* Incomplete / unrecognized WIFI: fragment — do not treat as a status reply. */
  return null;
}
