# ATEM USB Tally

Version 1.1.0. Program and Preview tally for Blackmagic ATEM switchers on two eight-channel USB HID relay boards (VID 16c0, PID 05df). No TallyArbiter required. See [CHANGELOG.md](CHANGELOG.md).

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
1. Extract or clone this repository.
2. Check physical paths with `udevadm info --attribute-walk --name=/dev/hidraw0` (repeat for each board). Edit `99-relays.rules` to match the actual ports. Defaults are 1-1.2 and 1-1.1. Keep each board on its assigned port.
3. Run `sudo bash install.sh`. This installs dependencies, restricted relay permissions and a systemd service. It refuses to overwrite an existing tally service or installation directory.
4. Open `http://<Pi-IP>:3000` on a trusted local network and save the switcher IP. Default example IP is 192.168.1.100. The configuration is saved beside tally.js. For custom mappings, edit config.json while stopped, using config.example.json as a reference.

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
- ATEM reconnect after a network cable pull and config loading on reboot were verified on the original six-camera installation. USB hotplug re-sync was added in v1.1.0 and power-loss recovery still needs hardware validation. Relays may retain stale states after disconnection. USB boot issues were observed on the original setup; cause unresolved.
- Installer and service are new and not hardware-tested. Do not run on an existing production installation.
- License: MIT. See [LICENSE](LICENSE).
