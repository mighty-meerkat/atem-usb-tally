# ATEM USB Tally

Version 1.1.1. Program and Preview tally for Blackmagic ATEM switchers on two eight-channel USB HID relay boards (VID 16c0, PID 05df). No TallyArbiter required. See [CHANGELOG.md](CHANGELOG.md).

## Features
- Full tally using the ATEM's own multiviewer rules: transitions (mix, dip, wipe, DVE, stinger), upstream and downstream keyers, SuperSource, and M/E 2 used as a source on M/E 1.
- Independent Program (red) and Preview (green) relays per camera, with an optional "Program overrides Preview" setting.
- Web UI on port 3000: switcher IP, tally options, live status, relay board status, live log and log download.
- Compact logging (one line per change listing only relays that changed), with an optional per-write mode for troubleshooting.
- Relay boards that are unplugged and reconnected get the current tally state back automatically.

## Requirements
- Raspberry Pi running Linux with systemd, Ethernet, Node.js 18 or newer and npm. Original prototype used Node 18.20.8; use a supported Node release for new deployments and test compatibility.
- Two compatible externally powered USB HID relay boards. Verify physical USB paths before installation.

## Installation (new installations only)
On a Raspberry Pi with Raspberry Pi OS and internet access, run:

```bash
curl -fsSL https://raw.githubusercontent.com/mighty-meerkat/atem-usb-tally/main/install.sh | sudo bash
```

This installs Node.js if needed, downloads the newest release, installs it to `/opt/atem-usb-tally` with its own service user, sets up the relay board rules and the `tally` service, keeps logs across reboots, and lists the USB ports the relay boards are plugged into. It refuses to run on a Pi that already has the tally service.

Then open `http://<Pi-IP>:3000` and save the switcher IP.

**Relay board ports.** Board 1 (cameras 1–4) must be on USB port `1-1.2` and board 2 (cameras 5–8) on `1-1.1`. The installer shows where each board was found. If yours differ, edit `/etc/udev/rules.d/99-atem-usb-tally.rules`, then run `sudo udevadm control --reload-rules && sudo udevadm trigger --subsystem-match=hidraw`. Keep each board on its assigned port.

**Relay boards with their own power supply** can feed 5 V back into the Pi through USB and stop it from booting. Use a USB power blocker (passes data, cuts 5 V) on each board's USB plug. See Limitations and testing.

To install from a downloaded copy instead, run `sudo bash install.sh` in the repository folder. To install a specific release: `curl -fsSL .../install.sh | sudo bash -s -- v1.1.0`.

For custom camera mappings, stop the service and edit `config.json` beside `tally.js`, using `config.example.json` as a reference.

## Updating
```bash
curl -fsSL https://raw.githubusercontent.com/mighty-meerkat/atem-usb-tally/main/update.sh | sudo bash
```

The updater finds the installation from the `tally` service, downloads the newest tagged release, backs up the current version to `backups/` beside `tally.js` (the last 5 are kept), installs the new version and restarts the service. If the new version does not start cleanly, it restores the previous version automatically. `config.json`, the service file and the relay board rules are not changed. Libraries are reinstalled only when they changed.

Options (add after `sudo bash -s --`):
- `--check`: show the installed and newest versions without changing anything
- `vX.Y.Z`: install a specific release, including going back to an older one
- `--force`: reinstall the same version

Only tagged releases are installed, never untested work on `main`.

## Relay mapping
| Camera | Board | Program | Preview |
|---|---|---|---|
|1|1|1|2|
|2|1|3|4|
|3|1|5|6|
|4|1|7|8|
|5|2|1|2|
|6|2|3|4|
|7|2|5|6|
|8|2|7|8|

Use COM and NO for compatible dry-contact tally inputs; leave NC unused. Verify the receiving device manual before wiring. For Panasonic AK-HCU250P red tally, the supplied manual excerpt identified pins 11 (H) and 12 (C); green tally pinout has not been verified. Do not apply external voltage for dry-contact operation.

## Web UI options
- **Program overrides Preview** (default on): a camera on Program keeps its green tally off. Turn off to mirror the ATEM multiviewer exactly, where a camera can be red and green at once (mid-transition, or keyed on air).
- **Web log size** (200 / 500 / 1000 / 2000 lines, default 500): lines kept in the browser view. Not saved across restarts.
- **Log every relay write** (default off): logs each of the 16 relay writes per change instead of one summary line.

Options are saved in `config.json`.

## Logs
The app logs to the systemd journal. **Download log** in the web UI returns the full journal history for the `tally` service as a text file; the service user needs journal access (the installer adds it to the `systemd-journal` group).

Raspberry Pi OS keeps the journal in RAM by default (`Storage=volatile`), so history is lost at every reboot. To keep it on disk, capped at 200 MB:

```bash
sudo mkdir -p /etc/systemd/journald.conf.d
printf "[Journal]\nStorage=persistent\nSystemMaxUse=200M\n" | sudo tee /etc/systemd/journald.conf.d/90-tally-persistent.conf
sudo systemctl restart systemd-journald
```

## Service management
`sudo systemctl status tally`, `sudo systemctl restart tally`, `journalctl -u tally -f`.

## Limitations and testing
- Original core relay writes and ATEM event handling are preserved. Packaging changes: portable configuration path, example IP, and configuration loading after WebSocket initialization (an earlier load order crashed at startup whenever config.json existed). v1.0.1 removes a manual reconnect that conflicted with atem-connection's built-in reconnection.
- Tally follows M/E 1 (program output). M/E 2 counts only when it is used as a source on M/E 1.
- Web interface has no authentication or TLS. Do not expose it to the internet or untrusted networks.
- ATEM reconnect after a network cable pull and config loading on reboot were verified on the original six-camera installation. USB hotplug re-sync was added in v1.1.0 and power-loss recovery still needs hardware validation. Relays may retain stale states after disconnection. Boot failures on the original setup were traced to the externally powered relay boards feeding 5 V back into the Pi over USB; the USB power blocker fix is pending verification.
- `install.sh` and `update.sh` were tested against a simulated Raspberry Pi (fresh install, updates, automatic rollback, library changes) but not yet on a fresh Pi. The installer refuses to run on an existing installation; use `update.sh` there.
- License: MIT. See [LICENSE](LICENSE).
