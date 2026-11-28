# Mizu 水

A very chill pixel-art koi pond. Swim, watch the seasons go by, and (soon) befriend rarer koi.
Web + Android (Capacitor). English & French.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build in dist/
```

## Controls

| Platform | Move | Faster | Abilities | Collection | Menu |
|---|---|---|---|---|---|
| Touch / mouse | press & drag anywhere (floating joystick) | – | round buttons | ▦ button | ⚙ button |
| Keyboard | WASD / ZQSD / arrows | Shift | Space, E/F | C / Tab | Esc |
| Gamepad | left stick / d-pad | triggers / bumpers | A/Cross, X/Square | Y/Triangle | Start / Options / + |

## Release pipeline

Every push to `main` runs `.github/workflows/release.yml`:

1. builds the web game and deploys it to **GitHub Pages**,
2. builds the Android **APK** and publishes it in a GitHub Release tagged `v<package.json version>`
   (release notes come from `changelog.json`).

### One-time setup

- **Pages**: *Settings → Pages → Source: GitHub Actions*.
- **APK signing** (required for updates to install over the previous version): run once

  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/setup-signing.ps1
  ```

  It creates `mizu-release.jks` and `signing-secrets.txt` (both git-ignored) and, if the GitHub CLI is
  installed, sets the secrets directly. Otherwise paste the 4 values from `signing-secrets.txt` into
  *Settings → Secrets and variables → Actions*: `MIZU_KEYSTORE_BASE64`, `MIZU_KEYSTORE_PASSWORD`,
  `MIZU_KEY_ALIAS`, `MIZU_KEY_PASSWORD`. Back both files up: losing the key breaks updates.
  Without these secrets the APK is signed with a throwaway debug key that changes every build.
