# Native preview validation — November 4, 2026

## Linux: Legion

- Host reports Legion; DMI product 83N0; SteamOS 3.9.5 build 20261023.100.
- AppImage launched normally in the existing Gamescope session, with sandbox enabled.
- Artifact SHA-256: `35e2b24e9617d29316303c367aab7683cff3e19424aa76af2fe4b4412d81c0b0`.
- Remote path: `/home/deck/Applications/Couchside-OpenPuck-QA/OpenPuck.AppImage`.
- Puck TEST-PUCK: firmware 0.9.40, protocol 19.
- Slot 1 online, 93% battery, -44 dBm at capture.
- 10-second check: 20 USB replies; wireless input stream active throughout most samples.
- Latest-release comparison: up to date, 0.9.40.
- Existing active-session USB ACL was sufficient; no permissions changed.
- Gaming-mode journal reports unavailable portal FileChooser; local file chooser still requires validation in desktop mode.

### Linux flash and pairing

- Switched to KDE Desktop Mode and closed Steam for direct pairing.
- Flash-tested AppImage SHA-256: `1d982f237da37234b7683322b6a5ea3bc334a84ec96c7b8ee9c8555ff1a7b55e`.
- Enter bootloader action worked for the sealed puck. SteamOS did not automount it;
  user selected **Mount and Open** for NICENANO in the desktop device menu.
- Remote `udisksctl mount` was denied by polkit; no policy or root workaround used.
- Utility detected `/run/media/deck/NICENANO`, wrote verified pinned 0.9.40,
  handled the final reboot-related EIO, and confirmed 100% transfer and USB return.
- Inspector reconnected to TEST-PUCK, build 0.9.40, protocol 19.
- All 98 pairing-table bytes were preserved: before/after SHA-256
  `79bf1cb4a66e6438f9d3ea4efd1fdddcf9c86685edf7a1c7248a6fedcd592888`.
- Found Linux HID serial omission (`HID_UNIQ` blank despite a USB serial).
  Added Linux-only fallback requiring exactly one matching USB controller in sysfs,
  then verifying that serial against the controller's own HID response before writes.
- Pair-tested final AppImage SHA-256: `ecba71a3c385b7126c35bd20e25fdb8c8bdb3f6cd340f7f85baabc9778999339`.
  The final artifact differs from the flash-tested one only in HID discovery/core
  helper code; its firmware write logic is unchanged.
- Direct pairing re-paired controller TEST-CONTROLLER (slot 2) to puck
  TEST-PUCK (slot 1), verified both records before commit, and preserved other slots.
- With controller USB unplugged (also confirmed absent from lsusb), slot 1 was
  online at 95% battery and -47 dBm. Final 10-second check passed with 20 USB
  replies and an active wireless input stream. Latest check: up to date, 0.9.40.
- Existing USB/hidraw ACLs were sufficient; no system permission changes made.
- 28 unit tests pass, including ambiguous/missing Linux serial fallback cases;
  pairing UI simulation passed after the fix.

## Windows: Windows test PC

- Physical ASRock B760I Lightning WiFi machine; Windows 11 Pro 10.0.26200.
- Portable EXE launched under the existing user desktop session at limited privilege.
- Artifact SHA-256: `1fd1801310d17612e11a6943e03387f034750311315286447e81762f08eadd35`.
- Remote path: `Downloads\Couchside-OpenPuck-QA\Couchside-OpenPuck.exe`.
- Native renderer reports Windows and 2.0.0-beta.1; firmware sources switch correctly.
- Flash and inspection test actions remain disabled without a device; no renderer errors during smoke checks.
- Temporary interactive launch task removed after launch; no startup task remains.
- After reseating directly in the tower, Windows enumerated puck TEST-PUCK
  (28de:1304) with all listed interfaces reporting OK.
- Real WebUSB inspection succeeded without a driver or permission change.
- Slot 1 online, 93% battery, -50 dBm at capture.
- 10-second check: 20 USB replies; wireless input stream active throughout most samples.
- Latest-release comparison: up to date, 0.9.40.

### Windows flash and pairing

- Entered bootloader through the new reinstall action; nice!nano mounted as F:.
- Reinstalled pinned 0.9.40 with the verified firmware checksum. Final build reported
  100% transfer, bootloader disappearance and new puck USB identity; success count 1.
- Found and fixed Windows completion errors: final `fsync` can return `UNKNOWN`
  after all bytes are written, and a removed drive marker `stat` can return `EINVAL`.
  Neither error alone proves success: complete transfer and USB reappearance remain required.
- Inspector reconnected in the same app session and read the expected puck identity/build.
- The full 98-byte pairing-table fingerprint matched before and after flashing:
  `79bf1cb4a66e6438f9d3ea4efd1fdddcf9c86685edf7a1c7248a6fedcd592888`.
- Controller USB enumeration required changing its cable/port. No driver changes made.
- Direct pairing button re-paired TEST-CONTROLLER to TEST-PUCK in the existing
  controller slot 2 / puck slot 1. Both records read back correctly before commit;
  original records saved privately under app user data. Other slots preserved.
- This was a same-device re-pair, not a Windows test of initially empty pairing slots.
- After controller USB disappeared from the Windows device list, the final wireless
  check passed: slot 1 online, 100% battery, -52 dBm, 20 USB replies over 10 seconds
  and an active wireless input stream. Firmware still reported up to date, 0.9.40.
- 27 unit tests pass, including regressions for the two observed Windows errors.

## Remaining acceptance

macOS preview physical writes, every controller button/axis, game compatibility,
and installer behavior remain unverified. Linux and Windows pairing tests used
existing same-device slots; fresh empty-slot pairing was tested on macOS.
Screenshots are local ignored QA artifacts in `qa/legion-native.png` and `qa/windows-native.png`.
