# Microsoft Store packaging

The x64 Store edition is a separate MSIX for Windows 10 build 19041 or later. It uses the desktop Electron UI, USB and HID flows. The Windows SDK packages the app without a private signing key. Microsoft signs the approved Store distribution. No job in this repository submits or publishes a package.

## Rehearse on Windows

Install Node 22.12 or later, the Visual Studio x64 C++ build tools and a current Windows SDK. From a clean checkout, run these commands.

```powershell
npm ci
npm test
npm run store:build -- --test
```

The test package under `dist/store-test/` uses a fictitious identity. It is for inspecting the archive only. Do not install or submit it. CI checks USB helper compilation, read-only enumeration, encrypted recovery after a forced first exit and the MakeAppx round trip. The normal desktop build remains separate.

## Prepare a private Store candidate

Reserve **Couchside OpenPuck Flasher** as an MSIX app. Open [Product identity](https://learn.microsoft.com/en-us/windows/apps/publish/view-app-identity-details) in Partner Center. Keep a JSON file outside the checkout with exactly these four fields.

| JSON field | Value |
| --- | --- |
| `name` | Package/Identity/Name |
| `publisher` | Package/Identity/Publisher, including CN= |
| `publisherDisplayName` | Package/Properties/PublisherDisplayName |
| `version` | Increasing four-part package version, ending in .0. Use 2.0.0.0 only for a first submission. |

All values are strings. Never add credentials or account documents. The Store ID is used separately for the public listing link. If the reserved title changes, update the manifest and listing before building.

```powershell
npm run store:build -- --identity ..\product.json
```

Check the MSIX and SHA-256 under `dist/store/`. Review the app title, version, publisher, Windows architecture and the single restricted capability, `runFullTrust`. It runs a classic desktop process at normal integrity. The native helper in `store/usb/` identifies the package, matches removable drives to USB parents and protects pairing backups with the current Windows account’s Data Protection API. Backup bytes pass through pipes and stay out of command arguments. The Store edition uses no PowerShell discovery, service, elevated installer, third-party driver or in-app software updater.

## Before submission

- Verify the [privacy notice](STORE-PRIVACY.md), support address, disclosure of local pairing data, access to GitHub and the offline notice inside the app. Exclude sensitive local data from optional cloud backups.
- Confirm a real package launch and Windows App Certification Kit results. Check the separate LocalState profile, encrypted backups, recovery after restart and coexistence with portable installs. Complete pending swaps in the edition that began them.
- On a spare receiver, check USB and HID access, slot readback, connection diagnostics, firmware re-enumeration, refusal of ambiguous devices, update and uninstall. Preserve an independent backup. A successful packaging check alone cannot verify these operations.
- Verify the screenshot examples and third-party licensing, explain the desktop capability and required hardware in reviewer notes, and hold publication for a separate decision.
