# Linux USB access

Mount the bootloader using your desktop file manager; normal file writes should
then work without root. Inspection accesses a different, vendor USB interface.

If **Connect puck** fails with an access error, an administrator can install this
narrow rule for a Steam-mode puck on a desktop using systemd-logind:

```udev
# /etc/udev/rules.d/70-couchside-openpuck.rules
SUBSYSTEM=="usb", ATTR{idVendor}=="28de", ATTR{idProduct}=="1304", TAG+="uaccess"
```

Reload rules with `sudo udevadm control --reload-rules`, then unplug and reconnect
the puck. This grants USB access to the active local desktop session. It does not
flash, format, or alter the device. Other distributions may require their USB
access group configuration. Do not grant world-writable access to all USB devices.

Inspect in Steam / Lizard mode. Console personalities may omit the vendor
interface; use the firmware's back-four + A recovery chord to return to Steam.

## Direct USB controller pairing

WebHID also needs access to the controller's hidraw interface. Add only the rule
matching your controller's USB product ID (shown by `lsusb`); for 28de:1302:

```udev
SUBSYSTEM=="hidraw", ATTRS{idVendor}=="28de", ATTRS{idProduct}=="1302", TAG+="uaccess"
```

Reload the rules and reconnect the controller. Close Steam before pairing.
This rule is scoped to that Valve controller model; do not grant access to all
hidraw devices. Native pairing was verified on SteamOS 3.9.5 using its existing access rules.
If the kernel omits the HID serial, connect only one controller of that model;
the utility reads its USB serial and verifies it against a direct controller reply.

## Advanced pairing

This section uses hidraw for the receiver as well as for wired controllers.
If the active user cannot open the receiver, check its ID with `lsusb` and add
only the matching line below to the same rules file. Reload and reconnect.

```udev
SUBSYSTEM=="hidraw", ATTRS{idVendor}=="28de", ATTRS{idProduct}=="1304", TAG+="uaccess"
SUBSYSTEM=="hidraw", ATTRS{idVendor}=="28de", ATTRS{idProduct}=="1305", TAG+="uaccess"
```

Close Steam and other configuration tools. An official Valve receiver can
provide HID pairing features without supporting OpenPuck firmware operations.
