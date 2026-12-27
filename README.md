# Couchside OpenPuck Flasher

Cross-platform desktop preview for flashing and inspecting the Couchside OpenPuck
fork. The Electron app runs from `desktop/`; the original macOS Swift 1.0 utility
remains in `src/` and `build.sh`.

## Run the desktop preview

Requires Node.js 22+ and npm:

```sh
npm ci
npm start
npm test
npm run test:ui
npm run test:inspect
npm run test:pairing
npm run test:advanced
npm run pack
npm run dist
```

`dist/` contains packages. Build each installer on its native operating system;
`.github/workflows/desktop.yml` provides macOS, Windows and Linux build jobs.
The workflow uploads preview artifacts only and never publishes a release.
The preview has its own application ID (`com.ets3d.openpuckflasher.preview`) and
does not replace the installed Swift app or reuse its permissions.

## Utility updates

At launch, the desktop utility checks the public GitHub releases for
`emerytech/openpuck-flasher` once. It sends no device IDs, pairing data or
installed version. Choose **Check for utility updates** in the header to
retry. Previews can see newer betas and stable versions. Stable installations
only see stable releases. **View download** opens the matching release page in
your browser. Download and install manually. A failed check never blocks USB
work. Microsoft Store installations use the Store instead.

## Flash firmware

1. Connect an nRF52840 board in its UF2 bootloader (double-tap reset).
2. Select the board. The default is the latest published Couchside fork.
   Pinned 0.9.40 and a local standard UF2 remain available.
3. Click **Flash OpenPuck**. Keep the board connected until the operation ends.
4. Open **Inspect & test** after the reboot to confirm the installed build and
   test a paired controller.

The app detects supported board markers on mounted volumes: `/Volumes` on macOS,
removable drive letters on Windows, and `/media`, `/run/media`, or `/mnt` on Linux.
It does not format drives, request administrator access, write raw disks, or
install a bootloader. Every UF2 block is checked, including family ID, length,
block numbering, duplicate addresses, and application-only flash boundaries.
Images that write settings, pairings or the bootloader are refused.
Pinned firmware additionally requires the known SHA-256. Latest release assets
use GitHub's SHA-256 digest when supplied. Local images have structural validation,
not publisher authentication. Standard updates are intended to preserve settings
and pairings; factory-reset UF2 files are not supported.

The utility matches the USB drive to the bootloader’s hardware ID and checks it
again before writing. A successful flash requires a full transfer, the bootloader
leaving, and a fresh WebUSB status from the same receiver with the expected
unmodified build. Close other configurators and use Steam / Lizard mode. If
verification is unavailable, use **Inspect & test** before retrying. A local file
has no trusted version to compare, so it always requires manual inspection.

Batch mode attempts each hardware ID once per session, with published builds
only. It stops on errors or an unconfirmed reboot. You can retry manually.

## Inspect an already-flashed puck

Use Steam / Lizard mode and close other configuration tools. Click **Connect puck**.
The inspector uses the vendor WebUSB interface and reads:

- Firmware build, modified-build marker, serial number, and protocol capabilities.
- Controller slot connectivity, battery, RSSI, and fresh input-report rate.
- A 10-second USB responsiveness and wireless input-stream check.
- An optional rumble command on protocol 21+; the user confirms physical vibration.

This is a connection test, not a complete button/axis, RF-range, pairing, or
console certification. Turn on an already-paired controller and exercise inputs.
No pairing records or controller settings are changed by inspection. A genuine
Valve puck shares the USB VID/PID but has no OpenPuck vendor protocol and is not
supported. Other emulation modes must be switched to Steam / Lizard first (the
back-four buttons + A recovery chord).

**Check for firmware updates** compares release-style semantic versions. Hash-only,
prerelease, and modified builds are reported as unknown; newer builds are never
labeled outdated. **Prepare firmware update** sends only the documented UF2-reboot
command, selects latest firmware, and turns batch mode off. The utility only
enables Flash for a matching bootloader. Use **Cancel targeted update** to
return to manual board selection. The preview does not implement staged in-place WebUSB
firmware streaming.

## Direct controller pairing

Connect the puck and Steam Controller 2 to the computer with USB data cables,
turn the controller on, and quit Steam or other controller tools. Connect the
puck in **Inspect & test**, then click **Find USB controller**. The utility reads
both devices, displays their exact serial numbers and chosen slots, and enables
**Pair controller**. One click writes and verifies the pairing on both sides.

Occupied slots belonging to other devices are never overwritten. Only a shared
pairing record proves an existing pairing. A matching name alone stops direct
pairing. Use Advanced pairing to review the devices or pair two empty slots.
Original records and the controller transport setting are saved
to `pairing-backups/` under the app's user-data directory before writes. These
files contain pairing keys and should be kept private. They are diagnostic backups,
not an automatic restore feature. No factory reset or erase command is sent.

The controller uses WebHID feature reports; the puck uses its WebUSB bond export
and single-slot write/commit commands. The wire protocol is described in the
upstream `ReversePuck/scpair.py` and `OpenPuck/webusb_config.cpp`. Commands have
read-back checks and a timeout. If a transfer fails midway, the app reports a
partial pairing. Reconnect both devices and review Advanced pairing before retrying.

After successful record verification the puck and controller reboot. Unplug only
the controller's cable, reconnect the inspector to the puck, and run the wireless
check. Record verification is not itself proof of a working radio connection.

## Advanced pairing

Open **Inspect & test → Advanced pairing** and close Steam. Choose **Add
receiver** for a Steam-mode OpenPuck or compatible Valve receiver, or **Add USB
controller** for a powered controller on a data cable. You can pair empty slots
without connecting the firmware inspector. The receiver must expose four
readable HID interfaces. Wireless commands need an active link and a receiver
that forwards controller settings. If a controller does not appear, try USB.

Each device starts collapsed. Expand its row to manage slots, or use **Pair
using empty slots** with the rows closed. Refreshing keeps your expanded rows
open. Closing **Advanced pairing** releases all devices.

Receiver **entries** are numbered for this connection only. USB interfaces can
appear in a different order each time. To rename or forget an occupied receiver
slot, connect the same OpenPuck in the inspector and press **Refresh**. The utility
shows physical slot numbers only for records uniquely matched to the receiver’s
export. Unverified records remain read-only, including those on Valve receivers.
You can still pair into empty entries or manage the controller’s own slots.

- Rename a pairing on either side with up to 15 printable ASCII characters.
  The device keeps its pairing even if both names change.
- **Forget** clears just the indicated side. A controller may disconnect
  immediately if its active pairing is removed.
- **Move** or **Swap** changes the controller slot order. Power cycle or restart
  the controller afterwards. Before swapping two occupied slots the utility
  saves their original records privately on this computer. If the controller
  disconnects between writes, reconnect it by USB and press **Refresh**.
  **Restore interrupted swap** is available only for the same controller and
  the exact duplicated records left by that swap. Confirm to restore the
  displaced pairing and verify both slots.
- To keep the original Valve puck, choose empty slots on a second receiver and
  on the controller. With the controller off, hold **Steam + A + R1** for slot
  1 or **Steam + A + L1** for slot 2.

Read the confirmation before saving. The utility rechecks the selected devices,
saves local pairing backups and verifies the affected tables after each write.
A lost connection can interrupt a multi-step change. Reconnect by USB and
refresh before retrying.

Advanced pairing has automated simulated-device coverage. Physical validation
of these new controls is still pending. Earlier hardware results below apply
to the existing inspector, flash and direct USB pairing flows.

## OS access

- **macOS:** allow Removable Volumes under System Settings → Privacy & Security →
  Files and Folders for this preview. Direct controller pairing also needs Input
  Monitoring when macOS denies HID access; grant it to the packaged Couchside app
  under Privacy & Security, then quit and reopen the app. An unsigned/unnotarized preview may require
  local development launch. Distribution needs Developer ID signing and notarization.
- **Windows:** bootloader writes use the mounted removable drive. WebUSB inspection
  requires the firmware's vendor interface to bind to WinUSB. Do not replace the
  controller HID or storage driver. Native driver and device behavior remains to
  be verified on Windows.
- **Linux:** mount the bootloader using the file manager as your user. WebUSB may
  need a narrowly scoped udev rule (see `docs/LINUX_USB.md`). AppImage support depends
  on the distribution; `.deb` is also configured. Do not run the app as root.

## Validation status

The macOS renderer, IPC, UF2 validation, file-write behavior against temporary
fixtures, frame parsing, and version comparison have automated tests. UI smoke
tests exercise both views, source selection, no-device behavior and compact sizing.
Automated tests never write to real USB storage. A live macOS read-only check on
puck TEST-PUCK reported build 0.9.40, protocol 19, 20 status replies over
10 seconds, and correctly reported up to date. No wireless controller was paired
during that check. Direct USB pairing then succeeded on macOS between controller
TEST-CONTROLLER (slot 2) and puck TEST-PUCK (slot 1), with both records
read back and verified before committing. macOS Input Monitoring permission was
required. With controller USB unplugged, slot 1 reported online at 100% battery
and -19 dBm. The 10-second check passed with 20 USB replies and an active
wireless input stream. Individual button/axis gameplay checks remain unverified. Native Linux AppImage inspection passed
on the Legion (SteamOS 3.9.5): the same puck returned 20 status replies, an active
wireless input stream, and the correct up-to-date result. Native Windows portable
launch, firmware-source controls and safe no-device behavior passed on a Windows test PC
(Windows 11 Pro 10.0.26200). After reseating the USB cable, Windows hardware inspection also passed: the same
puck returned 20 status replies, an active wireless input stream, and the correct
up-to-date firmware result. Windows then passed a real pinned-firmware reinstall,
with the complete pairing-table fingerprint preserved, and a direct same-device
USB re-pair with both records verified before commit, followed by a successful
wireless check with controller USB disconnected. Two Windows bootloader
disconnect error variants were fixed and covered by regression tests.
Linux also passed a physical reinstall with all pairing-table bytes preserved,
direct same-device USB pairing, and a final wireless check. SteamOS required the
user to mount NICENANO through its desktop device menu. A Linux HID serial
omission was fixed using a single-controller USB serial lookup plus direct HID
identity verification.
See `docs/NATIVE_VALIDATION.md` for the exact tested artifacts and remaining checks.
A packaged executable is not evidence that a physical flash or radio test passed.

## Sources and branding

The palette and couch mark reuse Couchside's existing website branding in
`ets3d/couchside`. OpenPuck firmware is the separate AGPL-3.0 project at
https://github.com/emerytech/openpuck. This utility downloads release firmware;
it does not embed firmware source or binaries. The status-frame wire layout and
commands are documented in that project's `OpenPuck/webusb_config.h` and `.cpp`.
The desktop code implements a small client of that protocol.

The legacy macOS utility can still be built with `./build.sh` (Xcode command-line
tools required). `./build.sh --sign` is its existing signed release pipeline.

Build-tool audit note: npm currently reports a moderate minimatch denial-of-service
advisory in electron-builder's development dependency tree. There are no npm
production dependencies and `npm audit --omit=dev` is clean. Do not use npm's
suggested forced downgrade of electron-builder as a fix; update the build tool
when its compatible dependency chain is available.
