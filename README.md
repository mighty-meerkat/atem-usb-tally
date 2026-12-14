# ATEM USB Tally

Version 1.0.1 — fixes an ATEM reconnect loop and adds the MIT license. See [CHANGELOG.md](CHANGELOG.md). Direct ATEM M/E 1 program and preview control of two eight-channel USB HID relay boards (VID 16c0, PID 05df). No TallyArbiter required.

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

## Service management
`sudo systemctl status tally`, `sudo systemctl restart tally`, `journalctl -u tally -f`.

## Limitations and testing
- Original core relay writes and ATEM event handling are preserved. Packaging changes: portable configuration path, example IP, and configuration loading after WebSocket initialization (an earlier load order crashed at startup whenever config.json existed). v1.0.1 removes a manual reconnect that conflicted with atem-connection's built-in reconnection.
- Only M/E 1 selected program/preview sources are monitored; not full composited tally.
- Web interface has no authentication or TLS. Do not expose it to the internet or untrusted networks.
- ATEM reconnect after a network cable pull and config loading on reboot were verified on the original six-camera installation with v1.0.1 code. USB hotplug recovery and power-loss recovery still need hardware validation. Relays may retain stale states after disconnection. USB boot issues were observed on the original setup; cause unresolved.
- Installer and service are new and not hardware-tested. Do not run on an existing production installation.
- License: MIT. See [LICENSE](LICENSE).
