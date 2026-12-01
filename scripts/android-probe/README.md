# Android probes

Small scripts that read Graphene's page on an Android device or emulator through Chrome DevTools, so a layout can be measured instead of
judged from a screenshot. They were written for the audits in `docs/audits/`. A debug build only: a release WebView cannot be inspected.

## Setup

```powershell
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
adb shell am start -n com.graphene.app/.MainActivity
adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof com.graphene.app)
```

The forward is made again each time the app starts (its pid changes). With several devices set `ANDROID_SERIAL`. Use a throwaway vault
(Settings, Vaults, New vault), never your own, and delete it afterwards.

## Scripts

| Script                                         | What it prints                                                                                                               |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `cdp.mjs <file.js>`                            | Runs the file in the page and prints its last expression as JSON. Every script below is run through it.                      |
| `popups.js`                                    | Each open popup against the window and the status and navigation bars (`off`, `underStatus`, `underNav`: all 0 when it fits) |
| `small-targets.js`                             | What a finger can hit on the screen that is smaller than 44 x 44 css px                                                      |
| `snapshot.js`                                  | The computed style of every element, for a before/after comparison of the same screen                                        |
| `snapshot-diff.mjs <before> <after> [pattern]` | What differs between two folders of snapshots                                                                                |

```powershell
node scripts/android-probe/cdp.mjs scripts/android-probe/popups.js
node scripts/android-probe/cdp.mjs scripts/android-probe/snapshot.js > before/note-view.json
node scripts/android-probe/snapshot-diff.mjs before after "settings|modal"
```

## Comparing two builds

1. Start both runs from the same remembered state (the app keeps the open note while it runs): the keys of the snapshots shift when the page
   behind a screen differs, and a due date that turns from "later" to "today" is a difference too.
2. Take one snapshot per screen, with the same waits, and compare the same screens. Two runs of one build give no differences.
3. When the page behind differs, compare only the part you changed with `pattern`.

## Driving the app

`adb shell input tap <x> <y>` takes device pixels: a css px times the device pixel ratio (2.625 on the emulator, 3.5 on the OnePlus test
phone). `adb shell input keyevent 4` is Back. **Back on the phone's list leaves the app** (and drops the forward), and the first Back with
the keyboard up only hides the keyboard: check where you are before pressing it.
