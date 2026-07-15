# LYNC — Local Network Chat

> Peer-to-peer chat, file transfer, and audio/video calls over your local network. No internet, no accounts, no servers.

---

## Features

- **Auto-discovery** — finds peers on your LAN via UDP broadcast/multicast
- **Instant messaging** — real-time TCP messaging with delivery
- **File transfer** — send any file with accept/reject dialog and progress indicator
- **Audio calls** — crystal-clear peer-to-peer audio via WebRTC
- **Video calls** — face-to-face video with camera/mic controls
- **Persistent identity** — username stored locally, auto-login on relaunch
- **Cross-platform** — macOS (.dmg) and Windows (.exe installer)

---

## Prerequisites

- **Node.js** v18 or later — https://nodejs.org
- **npm** v9 or later (comes with Node.js)

---

## Quick Start (Development)

```bash
# 1. Install dependencies
npm install

# 2. Run in development mode
npm run dev
```

This launches both the Vite dev server (renderer) and Electron simultaneously. Hot-reload is enabled for the React UI.

> **First launch**: You'll be asked to enter a display name. This is stored locally and used on subsequent launches.

---

## Building for Distribution

### Build for your current platform

```bash
npm run dist
```

### Build for macOS (creates .dmg and .zip)

```bash
npm run dist:mac
```

Output: `release/` folder containing:
- `LAN Chat-1.0.0-arm64.dmg` (Apple Silicon)
- `LAN Chat-1.0.0.dmg` (Intel)

### Build for Windows (creates .exe installer and portable)

```bash
npm run dist:win
```

Output: `release/` folder containing:
- `LAN Chat Setup 1.0.0.exe` (NSIS installer)
- `LAN Chat 1.0.0.exe` (portable)

### Build for both platforms (requires macOS with cross-compilation tools)

```bash
npm run dist:all
```

---

## Sharing the App

### macOS
1. Run `npm run dist:mac`
2. Share the `.dmg` file from the `release/` folder
3. Recipients double-click the `.dmg`, drag **LAN Chat** to Applications, and launch

> **macOS Gatekeeper**: If users see "unidentified developer" warning, they can right-click the app and select **Open**, then click **Open** in the dialog. This only needs to be done once.

### Windows
1. Run `npm run dist:win`
2. Share either:
   - **`LAN Chat Setup 1.0.0.exe`** — standard installer (recommended for most users)
   - **`LAN Chat 1.0.0.exe`** — portable, runs without installing
3. Recipients run the installer or double-click the portable exe

> **Windows SmartScreen**: Windows may show a warning for unsigned apps. Click **More info → Run anyway**.

---

## App Icons

Place your icon files in the `assets/` folder before building:

| Platform | File | Size |
|----------|------|------|
| macOS    | `assets/icon.icns` | 512×512 (use `.icns` format) |
| Windows  | `assets/icon.ico`  | Multi-size `.ico` file |

**Quick icon generation:**
- Use [iconutil](https://developer.apple.com/library/archive/documentation/GraphicsImaging/Conceptual/OpenWithURLs/OpenWithURLs.html) on macOS to convert PNG → ICNS
- Use [ImageMagick](https://imagemagick.org) for ICO: `magick icon.png -resize 256x256 icon.ico`
- Or use an online converter like https://cloudconvert.com

---

## Networking Details

| Protocol | Port | Purpose |
|----------|------|---------|
| UDP broadcast | 45555 | Peer discovery announcements |
| UDP multicast | 45555 | Peer discovery (239.255.45.55) |
| TCP (auto) | random | Messaging, file transfer, WebRTC signaling |

**Firewall**: Make sure the app is allowed through your OS firewall. On first launch, macOS and Windows will ask for network permissions — click **Allow**.

**Router**: Works on any standard LAN. No port forwarding needed. All traffic stays on your local network.

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│  Renderer Process (React + WebRTC)                      │
│  - UI, state management                                 │
│  - WebRTC peer connections (browser APIs)               │
│  - Audio/video streams                                  │
└──────────────┬──────────────────────────────────────────┘
               │ IPC (contextBridge)
┌──────────────▼──────────────────────────────────────────┐
│  Main Process (Node.js)                                 │
│  ┌─────────────┐  ┌──────────────────────────────────┐  │
│  │  Discovery  │  │         TCP Server               │  │
│  │  (UDP 45555)│  │  - Message routing               │  │
│  │  broadcast/ │  │  - File transfer                 │  │
│  │  multicast  │  │  - WebRTC signal relay           │  │
│  └─────────────┘  └──────────────────────────────────┘  │
│  ┌─────────────────────────────────────────────────┐    │
│  │  Local Store (JSON in app data folder)          │    │
│  └─────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────┘
```

---

## Troubleshooting

**"No peers found" after launching**
- Make sure both devices are on the same network (same WiFi or wired LAN)
- Check that your firewall allows the app (see networking details above)
- Some managed/corporate networks block UDP broadcast — try a home router

**File transfer stuck at 0%**
- Ensure TCP connections are established (peer shows green status dot)
- Large files (>50MB) may take a moment to start; they're loaded into memory

**Camera/microphone not working**
- macOS: Go to System Settings → Privacy & Security → Camera/Microphone and enable LAN Chat
- Windows: Settings → Privacy → Camera/Microphone and ensure the app has permission

**App won't open on macOS (Gatekeeper)**
- Right-click the app icon → Open → Open in the dialog
- Or: System Settings → Privacy & Security → scroll down → click "Open Anyway"

---

## Data & Privacy

- All data stays on your local network — nothing is sent to any external server
- User config stored at:
  - macOS: `~/Library/Application Support/lan-chat/lan-chat-config.json`
  - Windows: `%APPDATA%\lan-chat\lan-chat-config.json`
- Received files are saved to your **Downloads** folder

---

## License

MIT — free to use, modify, and distribute.
