<div align="center">
  <img src="assets/syncline-icon-512.png" alt="SyncLine" width="96" height="96" />
  <h1>SyncLine</h1>
  <p><strong>One free, open-source music player for YouTube Music, SoundCloud &amp; Spotify.</strong></p>
  <p>
    <a href="https://github.com/wzmeyd/SyncLine-Releases/releases/tag/v0.1.0"><strong>Download v0.1.0</strong></a>
    &nbsp;•&nbsp;
    <a href="https://t.me/SyncLine_music">Telegram Channel</a>
    &nbsp;•&nbsp;
    <a href="#screenshots">Screenshots</a>
    &nbsp;•&nbsp;
    <a href="#installation-notes">Install Notes</a>
  </p>
</div>

---

## Download (`v0.1.0`)

All installers are built transparently from this repository via GitHub Actions.

| Platform | Architecture | Direct Download |
| :--- | :--- | :--- |
| **Windows** | `x64` Installer (`.exe`) | [SyncLine-Setup-0.1.0-x64.exe](https://github.com/wzmeyd/SyncLine-Releases/releases/download/v0.1.0/SyncLine-Setup-0.1.0-x64.exe) |
| **macOS** | Apple Silicon M1–M4 (`.dmg`) | [SyncLine-0.1.0-mac-arm64.dmg](https://github.com/wzmeyd/SyncLine-Releases/releases/download/v0.1.0/SyncLine-0.1.0-mac-arm64.dmg) |
| **macOS** | Intel `x64` (`.dmg`) | [SyncLine-0.1.0-mac-x64.dmg](https://github.com/wzmeyd/SyncLine-Releases/releases/download/v0.1.0/SyncLine-0.1.0-mac-x64.dmg) |
| **Android** | Universal (`.apk`) | [SyncLine-0.1.0-android.apk](https://github.com/wzmeyd/SyncLine-Releases/releases/download/v0.1.0/SyncLine-0.1.0-android.apk) |
| **iOS (iPhone)** | `arm64` (`.ipa` via SideStore / AltStore) | [SyncLine-0.1.0-ios.ipa](https://github.com/wzmeyd/SyncLine-Releases/releases/download/v0.1.0/SyncLine-0.1.0-ios.ipa) |
| **Linux** | `x86_64` (`.AppImage`) | [SyncLine-0.1.0-x86_64.AppImage](https://github.com/wzmeyd/SyncLine-Releases/releases/download/v0.1.0/SyncLine-0.1.0-x86_64.AppImage) |

---

## Screenshots

### Home &amp; 5 Taste-Tuned Mixes
![SyncLine Home](docs/screenshots/home.png)

### Unified Search (YouTube Music + SoundCloud + Spotify)
![SyncLine Unified Search](docs/screenshots/search.png)

### Live Co-Listening Rooms (`SYNC-XXXX`) &amp; Friend Chat
![SyncLine Co-Listening Rooms](docs/screenshots/rooms.png)

---

## Features

- **Unified search &amp; cross-platform playlists** — mix tracks from YouTube Music, SoundCloud, and Spotify in the same queue and playlists.
- **Instant Taste Import by link** — paste a SoundCloud profile/likes URL or a Spotify / YouTube Music playlist link to generate 5 personalized mixes right away.
- **Synced karaoke lyrics** — fullscreen real-time synced lyrics powered by LRCLIB with click-to-seek.
- **Live Co-Listening Rooms (`SYNC-XXXX`)** — create a room, share the code, and listen in sync with friends with a shared queue and room chat.
- **Social profiles &amp; 1-on-1 DM chat** — see what friends are playing, send friend requests, and drop your currently playing track into chat in 1 click.
- **Cloud-synced accounts** — likes, playlists, friends, and chats sync across Windows, macOS, Linux, and Android.
- **3 languages &amp; auto-updates** — English, Ukrainian (`Українська`), and Russian (`Русский`), with built-in automatic updates.

---

## Installation Notes

Because SyncLine is a free solo open-source project without paid Microsoft/Apple code-signing certificates yet, your OS may show an unsigned-app warning on first launch:

- **Windows (SmartScreen):** click **More info** → **Run anyway**.
- **macOS (Gatekeeper):** drag `SyncLine.app` to `Applications`, then run once in Terminal:
  ```bash
  xattr -cr /Applications/SyncLine.app
  ```
- **Android:** allow installing unknown apps for your browser/Telegram, then install the `.apk`.
- **Linux:**
  ```bash
  chmod +x SyncLine-0.1.0-x86_64.AppImage && ./SyncLine-0.1.0-x86_64.AppImage
  ```

---

## Tech Stack

- **Desktop:** Electron + React + TypeScript + Vite
- **Android:** Capacitor 6 + native Java `ForegroundService` &amp; `MediaSessionCompat`
- **Cloud Sync &amp; Rooms:** Node.js + WebSocket + PostgreSQL
- **CI/CD:** GitHub Actions (native runners for Windows, macOS, Linux, and Android)
