/** Match firmware PM_WIFI_SSID_MAX / PM_WIFI_PSK_MAX (bytes). */
export const WIFI_SSID_MAX_LEN = 32;
export const WIFI_PSK_MAX_LEN = 64;

const byteLength = (value: string) => new TextEncoder().encode(value).length;

/** Double quotes, with \ and " escaped, as the firmware tokenizer expects. */
function quoteCliArg(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Why these credentials cannot be sent, or null when they are fine. */
export function wifiCredentialError(ssid: string, password: string): string | null {
  if (ssid.length === 0) {
    return 'SSID is required.';
  }
  /* A line break would end the command early and run the rest as a new command. */
  if (/[\u0000-\u001f\u007f]/.test(ssid + password)) {
    return 'SSID and password cannot contain line breaks or control characters.';
  }
  if (byteLength(ssid) > WIFI_SSID_MAX_LEN) {
    return `SSID is too long (max ${WIFI_SSID_MAX_LEN} bytes).`;
  }
  if (byteLength(password) > WIFI_PSK_MAX_LEN) {
    return `Password is too long (max ${WIFI_PSK_MAX_LEN} bytes).`;
  }
  return null;
}

/**
 * Build `wifi connect …`. Arguments are quoted only when one contains a space,
 * which needs firmware with a quote-aware parser. Everything else keeps the
 * plain form that every firmware version accepts.
 */
export function formatWifiConnectCmd(ssid: string, password: string): string {
  const quote = /\s/.test(ssid + password);
  return quote
    ? `wifi connect ${quoteCliArg(ssid)} ${quoteCliArg(password)}`
    : `wifi connect ${ssid} ${password}`;
}

/** Hide credentials before a command reaches the on-screen debug console. */
export function redactWifiCommand(command: string): string {
  return command.replace(/^(wifi connect) .+$/, '$1 <credentials hidden>');
}
