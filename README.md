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
- **APK signing** (otherwise the APK is signed with a throwaway debug key and updates won't install over each other):

  ```bash
  keytool -genkeypair -v -keystore mizu-release.jks -alias mizu -keyalg RSA -keysize 2048 -validity 36500
  ```

  Then add these repository secrets (*Settings → Secrets and variables → Actions*):

  | Secret | Value |
  |---|---|
  | `MIZU_KEYSTORE_BASE64` | `base64 -w0 mizu-release.jks` output |
  | `MIZU_KEYSTORE_PASSWORD` | keystore password |
  | `MIZU_KEY_ALIAS` | `mizu` |
  | `MIZU_KEY_PASSWORD` | key password |

  Keep the `.jks` file safe and out of git.
