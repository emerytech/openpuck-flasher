# Couchside OpenPuck Flasher privacy notice

**Microsoft Store edition for Windows** · December 27, 2026

This notice covers the Windows app distributed through the Microsoft Store by ETS3D LLC. You can use it without a Couchside account, the mobile app or the Couchside agent.

## What the app reads

While open, the app checks removable drives for the board identification file `INFO_UF2.TXT`. It uses Windows device information to identify compatible boards and match a USB receiver to its drive. It reads a local firmware file only when you choose one.

When you connect a receiver or controller, the app can read device names and serial numbers, firmware details, pairing slots, battery level, signal strength and input activity. These details help you identify the hardware, check its connection and choose the right device before a change.

## What stays on your PC

Before changing pairings, the app saves a local backup. It can include serial numbers, labels, wireless pairing keys and controller connection settings. A separate recovery record can help restore a controller if a swap stops halfway. The app encrypts these records individually using the Windows Data Protection API under your Windows account. Other software running under your Windows login may still be able to access them. Keep the files private.

The Store edition uses its own local profile and does not import the portable app’s files. Downloaded firmware is cached for reuse. The app has no analytics or advertising service and does not upload your hardware details, pairing records, session log or local firmware to Couchside or GitHub.

## When the app connects to the internet

Checking for firmware updates or flashing a published build can contact GitHub and its download services over HTTPS. This includes automatic flashes if you turn on batch flashing. GitHub can receive your IP address, request time, requested release or file and the name of this app in the request header. See [GitHub’s privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

To avoid firmware requests, leave batch flashing off, skip online update checks and choose a trusted local UF2 file if you need to flash. The Microsoft Store and Windows handle app distribution and system services separately under [Microsoft’s privacy statement](https://www.microsoft.com/privacy/privacystatement).

## Your controls

- Review connected hardware in **Inspect & test**. Disconnect the devices or close the app when finished.
- **Session activity** can show serial numbers, file names, drive locations and error details. The app keeps up to 200 recent entries in memory. **Copy log** puts them on the Windows clipboard, where clipboard history or synchronization may retain them. Remove identifying details before sharing. Closing the app clears its in-memory log.
- The Store app’s data folder is under `%LOCALAPPDATA%\Packages\<package-family-name>\LocalState\Couchside OpenPuck\`. The package family name identifies the installed Store app. Pairing backups stay in `pairing-backups` until removed. A completed swap or recovery clears its pending record.
- **Finish any interrupted swap before deleting local data.** Removing the recovery record can prevent the app from restoring that swap. To clear the entire Store profile, close the app, open Windows **Settings → Apps**, select **Couchside OpenPuck Flasher** under **Installed apps** or **Apps & features**, then choose **Advanced options → Reset**. This permanently removes local app data, including backups and cached firmware. Your devices keep their firmware and saved pairings. Copies you made separately, including clipboard entries, have their own storage settings.

## Contact

Email [support@couchside.tv](mailto:support@couchside.tv) with questions about your data. If you contact us, we receive your email address and whatever you choose to send so we can respond. Please keep pairing backups and keys out of email and public issue reports.
