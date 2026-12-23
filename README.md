# Silicon Labs MG24 Web Bluetooth Fan Controller Demo

A modern, technical web application demonstrating the integration of three core technologies on the Silicon Labs MG24 microcontroller:

- **Bluetooth Connectivity** (Web Bluetooth SPP)
- **Motor Control** (PWM-based speed regulation)
- **Anomaly Detection** (AI/ML edge processing)

This demo is designed for exhibition environments, showcasing how the xG24 platform enables seamless IoT home appliance control through a web-based interface.

## Features

### Motor Control
- **Stop:** Stops the motor completely (sends `E0` on MG26, `M0` on the other boards)
- **Low / High:** Preset speeds that depend on the board:
  - SiWG917 and MG24: 30 / 50 rad/sec (~287 / ~477 RPM)
  - MG26: 100 / 250 rad/sec (~955 / ~2387 RPM), because its sensorless control needs at least 100 rad/sec
- **Custom:** Any whole-number setpoint from -300 to 300 rad/sec (negative runs in reverse, 0 stops)
- **Clear fault (F):** Clears a latched motor fault (MG26 only)
- **Auto-Shutoff:** Lets the firmware stop the motor by itself on a sustained anomaly (not available on MG26)

The two presets are defined by `presetRadS` in each board profile in `client/src/lib/ble-profiles.ts`; the button labels are generated from it, so changing a setpoint cannot leave a stale label behind.

The highlighted button is the last command sent, so it stays put while the motor ramps. If the board reports something else for 3 seconds (a fault, or a command from another interface), the highlight follows the board.

### Real-Time Telemetry Display
- **Motor Status:** Running, Stop, or Error states with LED indicator
- **Speed Display:** Shows both RPM and rad/sec in real-time, as whole numbers. While the measured speed is within 3 rad/sec of the set speed, the set speed is shown (the debug console shows the exact values)
- **Anomaly Detection:** AI/ML anomaly state, plus the 0–100 score and meter when the firmware reports one
- **Connection Status:** Live Bluetooth connection indicator

### Modern Technical Design
- Clean, professional interface optimized for exhibition viewing
- Responsive layout that works on tablets and displays
- Smooth animations and interactive feedback

## Technical Stack

- **Frontend:** React 19 + TypeScript + Tailwind CSS 4
- **Communication:** Web Bluetooth API (SPP - Serial Port Profile)
- **Hosting:** GitHub Pages or any static web server
- **Browser Support:** Chrome, Edge, Opera (requires Web Bluetooth support)

## Hardware Requirements

- One of the supported boards running the motor control firmware:
  - Silicon Labs MG24 development board or Arduino Nano Matter (SPP firmware example)
  - Silicon Labs EFR32MG26 board (single-SoC motor firmware, advertised as "Motor Control Demo")
  - Silicon Labs SiWG917 board (predictive-maintenance firmware, adds Wi-Fi)
- Device with Bluetooth 5.0+ and Web Bluetooth API support
- USB power for the motor control board

## Getting Started

### Development Setup

1. **Install dependencies:**
   ```bash
   cd fan-controller-demo
   pnpm install
   ```

2. **Start development server:**
   ```bash
   pnpm dev
   ```
   The application will be available at `http://localhost:3000`

3. **Build for production:**
   ```bash
   pnpm build
   ```

### Using the Demo

1. **Connect to Device:**
   - Click the "Connect Device" button in the left panel
   - Select your Silicon Labs motor control board from the browser's Bluetooth device list
   - Wait for connection confirmation (status will show "Connected")

2. **Control the Motor:**
   - Click **Stop** to halt the motor
   - Click **Low** or **High** to run at the preset speed shown on the button
   - On MG26, click **Clear fault** to clear a latched fault (sends F)

3. **Monitor Feedback:**
   - Real-time motor status updates from the device
   - Speed display in both RPM and rad/sec
   - Anomaly detection indicator shows system health
   - LED indicators provide visual feedback

4. **Disconnect:**
   - Click "Disconnect" to safely close the Bluetooth connection

## Communication Protocol

### Command Format
Commands are sent to the motor control board as simple text strings:
- `E0` - Stop motor on MG26
- `M0` - Stop motor on SiWG917 and MG24
- `M30` / `M50` - Low / High preset on SiWG917 and MG24
- `M100` / `M250` - Low / High preset on MG26
- `M<n>` - Any setpoint in -300..300 rad/sec; negative runs in reverse
- `F` - Clear a latched fault (MG26 only)
- `AOFF1` / `AOFF0` - Enable / disable firmware auto-shutoff (not on MG26)

Each command is terminated with a newline character (`\n`).

### Feedback Format
The motor control board sends feedback several times per second (every 100 ms on MG26). Two formats are accepted, and the UI adapts to whichever the board sends. Both may carry an optional `mode:` suffix naming the sensor driving the edge model:

```
Motor: <status>  Speed: <speed_value> Anomaly: <score>% [mode: <imu|audio>]
Motor: <status>  Speed: <speed_value> Anomaly: <NORMAL|SLOWED|BLOCKED> [mode: <imu|audio>]
```

**Example:**
```
Motor: Running  Speed: 29.87 Anomaly: 12%
Motor: Running  Speed: 49.50 Anomaly: 95% mode: audio
Motor: Running  Speed: 49.72 Anomaly: SLOWED
Motor: Stop  Speed: 0.00 Anomaly: 0%
```

**Status Values:**
- `Running` - Motor is actively spinning
- `Stop` - Motor is stopped
- `Error` - Motor encountered an error condition

**Speed Value:**
- Floating-point number representing current speed in rad/sec
- Signed. Setpoints stop at 300, but readings up to 400 are accepted because the motor can overshoot

## Anomaly Detection

The edge model on the board reports how far the fan has drifted from normal running. Boards that send a numeric score drive the percentage readout and meter bar; boards that send only a state drive the state readout, and the meter shows a dash rather than a fabricated number.

The score is mapped to a state at fixed thresholds (`ANOMALY_SLOWED_SCORE` and `ANOMALY_BLOCKED_SCORE` in `client/src/lib/telemetry-parser.ts`):

| Score | State | Meter |
| --- | --- | --- |
| 0–39 | `NORMAL` | green, "Normal" |
| 40–79 | `SLOWED` | amber, "Warning" |
| 80–100 | `BLOCKED` | red, "Critical" |

The meter bands read from those same constants, so the percentage and the state readout can never disagree.

With **Auto-Shutoff** enabled (`AOFF1`), the firmware stops the motor itself once an anomaly persists, rather than relying on the operator. The toggle reflects what the app last sent; it resets to off on disconnect, matching the firmware default. The MG26 firmware has no `AOFF` command, so the toggle is disabled there.

### Detection Modes

The model scores IMU data. When a frame reports `mode: audio`, the board is streaming audio and the model is not scoring, so any number still present in the frame is stale.

Rather than greying out a single indicator, the Anomaly Detection panel switches to a dedicated audio state: a violet card with a level indicator, the heading "Scoring paused — audio mode", and an explanation. The score meter and the NORMAL/SLOWED/BLOCKED readout are hidden while it is showing, so a stale number cannot be mistaken for a live reading; the value that arrived is still noted on the card and logged verbatim to the debug console. A badge next to the panel heading names the current mode whenever the firmware reports one.

A frame with no `mode:` suffix counts as active, since that firmware only ever scores IMU. (The original implementation set `anomalyActive = mode === 'imu'`, which greyed out the indicator permanently on firmware that never sends the suffix.)

### Debug Console

The **DBG** button at the bottom right opens a log of SPP traffic. Received telemetry is shown exactly as the board sent it, including the raw score and any `mode:` suffix, rather than as a summary rebuilt from parsed fields. Connection events, such as which board profile matched, appear as `INFO` lines.

## Browser Compatibility

| Browser | Support | Notes |
| --- | --- | --- |
| Chrome | ✅ Full | Recommended for CES demo |
| Edge | ✅ Full | Chromium-based, fully supported |
| Opera | ✅ Full | Chromium-based, fully supported |
| Firefox | ❌ None | Web Bluetooth not implemented |
| Safari | ⚠️ Partial | Limited support, not recommended |

**Note:** Web Bluetooth requires HTTPS on production deployments (localhost is exempt during development).

**Wi-Fi from the hosted page:** The SiWG917 serves plain HTTP on the local network, and browsers can block that from a page opened over HTTPS. If Wi-Fi cannot reach the board from the hosted page, run the UI locally at `http://localhost:3000/motor-ble-controller/`.

## Exhibition Setup Guide

### Pre-Demo Checklist
1. ✅ Verify motor control board is powered and running SPP firmware
2. ✅ Test Web Bluetooth connection in Chrome/Edge
3. ✅ Confirm all three control modes (Stop, Low, High) send commands correctly
4. ✅ Verify feedback messages are received and displayed
5. ✅ Check anomaly detection triggers appropriately
6. ✅ Test on the display device (tablet/monitor) that will be used at CES

### Demo Flow (2-3 minutes)
1. **Introduction (30s):** "This is the Silicon Labs MG24 microcontroller, integrating Bluetooth, Motor Control, and AI/ML anomaly detection."
2. **Connect (20s):** Click "Connect Device" and select the motor board
3. **Demonstrate Modes (60s):**
   - Click Stop → Show motor stopping
   - Click Low → Show motor running at the low preset
   - Click High → Show motor running at the high preset
4. **Highlight Features (30s):**
   - Point out real-time telemetry display
   - Explain anomaly detection indicator
   - Show Bluetooth connectivity status
5. **Technical Discussion (30s):** Discuss integration of three technologies on single MCU

### Troubleshooting at CES

| Issue | Solution |
| --- | --- |
| "Web Bluetooth Not Supported" | Ensure using Chrome/Edge, not Firefox or Safari |
| Device not appearing in scan | Check motor board is powered and in pairing mode |
| Commands not sending | Verify Bluetooth connection is active (green indicator) |
| No feedback received | Check motor board firmware is running SPP example |
| "No supported SPP service on this device" | The board exposes an unknown GATT service UUID. The error lists what was found — add it as a profile in `client/src/lib/ble-profiles.ts` |
| Anomaly keeps triggering | Verify motor board is responding with correct speed values |

## Technical Implementation Details

### Web Bluetooth SPP Connection
The application uses the Web Bluetooth API to establish a connection to the SPP (Serial Port Profile) service. All supported boards advertise the same service UUID:

- **Advertised Service UUID:** `4880c12c-fdcb-4077-8920-a450d7f9b907` (Custom SPP Service)

The board is identified after connecting, from the UUIDs its GATT table exposes. MG26 and MG24 expose the same ones, so the MG26 is recognised by its exact Bluetooth name, `Motor Control Demo`:

| Board | GATT Service UUID | GATT Characteristic UUID |
| --- | --- | --- |
| MG24 / Arduino Nano Matter | `4880c12c-fdcb-4077-8920-a450d7f9b907` | `fec26ec4-6d71-4442-9f81-55bc21d658d6` |
| MG26 (named `Motor Control Demo`) | `4880c12c-fdcb-4077-8920-a450d7f9b907` | `fec26ec4-6d71-4442-9f81-55bc21d658d6` |
| SiWG917 predictive maintenance | `4880c12c-fdcb-4077-2089-50a407b9f9d7` | `fec26ec4-6d71-4442-819f-bc55d658d621` |

The SiWG917 firmware builds its GATT table from Si91x `uuid_t` byte arrays whose ordering does not round-trip through Chrome, which is why the same firmware constants surface with the trailing groups byte-swapped.

After the GATT connection is up, `resolveBleProfile()` in `client/src/lib/ble-profiles.ts` enumerates the services the board actually exposes and matches them against the table above. It deliberately avoids requesting a UUID the board does not have, because such a lookup stalls BlueZ ATT for roughly 30 seconds and delays telemetry. The matched board is logged to the in-app debug console (the **DBG** button, bottom right).

Wi-Fi commands only exist in the SiWG917 firmware. On an MG24 or MG26 board the Wi-Fi UI is hidden, no Wi-Fi probe is sent, and a short notice says so for 5 seconds after connecting.

The browser remembers only the names of networks the board has joined, never passwords, and the debug console hides the credentials. Network names or passwords with spaces are sent in double quotes, which needs SiWG917 firmware that understands quoted arguments.

### Message Parsing
Incoming feedback is buffered until a line is complete, then parsed using regex patterns to extract:
- Motor status (Running/Stop/Error)
- Current speed in rad/sec

Speed is then converted to RPM using the formula:
```
RPM = (rad/sec × 60) / (2π)
```

### State Management
The application maintains real-time state for:
- Connection status
- Current motor mode (Stop/Low/High)
- Motor status and speed
- Anomaly detection state
- Last update timestamp

## Color Scheme

The modern technical design uses:
- **Deep Slate Blue** (`oklch(0.35 0.12 260)`) - Primary color, trust and technology
- **Vibrant Cyan** (`oklch(0.65 0.2 200)`) - Accent color, energy and connectivity
- **Emerald Green** (`oklch(0.6 0.15 140)`) - Success state, motor running
- **Amber** (`oklch(0.7 0.15 60)`) - Warning state, caution
- **Coral Red** (`oklch(0.6 0.2 20)`) - Error state, critical issues

## Typography

- **Headlines:** Poppins 700 (bold, modern)
- **Body Text:** Inter 400 (clean, readable)
- **Technical Values:** Roboto Mono 500 (monospace for precision)

## Deployment

### Static Hosting (GitHub Pages, Netlify, Vercel)
1. Build the project: `pnpm build`
2. Deploy the `dist` folder to your hosting service
3. Ensure HTTPS is enabled (required for Web Bluetooth in production)

### Local Development
```bash
pnpm dev
```
Access at `http://localhost:3000` (HTTP is allowed for localhost)

## Project Structure

```
fan-controller-demo/
├── client/
│   ├── public/
│   │   └── images/
│   │       ├── hero-circuit-bg.png
│   │       └── motor-control-hero.png
│   ├── src/
│   │   ├── pages/
│   │   │   ├── FanController.tsx    (Main demo interface)
│   │   │   └── NotFound.tsx
│   │   ├── components/
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   └── index.css                (Design tokens and styles)
│   └── index.html
├── server/
│   └── index.ts                     (Express server for production)
├── package.json
└── README.md
```

## Future Enhancements

Potential features for future versions:
- Historical data logging and visualization
- Advanced anomaly detection with ML models
- Multi-device support (control multiple motors)
- Mobile app version
- Voice control integration
- Real-time performance metrics dashboard

## Support & Troubleshooting

### Common Issues

**Q: "Your browser can't use Web Bluetooth"**
A: Your browser doesn't support Web Bluetooth API. Use Chrome, Edge, or Opera instead.

**Q: Connection fails immediately**
A: Ensure the motor control board is powered, running SPP firmware, and in pairing mode.

**Q: Commands send but motor doesn't respond**
A: Verify the motor board firmware is correctly programmed with the SPP example.

**Q: Feedback not updating**
A: Check that the motor board is sending feedback in the correct format: `Motor: <status>  Speed: <value>`

## License

© 2025 Silicon Labs. All rights reserved.

## Version

**v1.0.0** - Initial release for CES 2025 demo

---

For more information about Silicon Labs MG24, visit: [silicon-labs.com](https://www.silicon-labs.com)
