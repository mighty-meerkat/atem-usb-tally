# Changelog

## v1.1.1 — 2026-12-16

### Added
- **One-line install** for a new Raspberry Pi:
  `curl -fsSL https://raw.githubusercontent.com/mighty-meerkat/atem-usb-tally/main/install.sh | sudo bash`
  Installs Node.js if needed, downloads the newest release, sets up the service and relay board rules, keeps logs across reboots and lists the USB ports the relay boards are on.
- **One-line update** (`update.sh`) for any existing installation, including installs made before the installer existed:
  `curl -fsSL https://raw.githubusercontent.com/mighty-meerkat/atem-usb-tally/main/update.sh | sudo bash`
  Installs the newest tagged release, backs up the current version (last 5 kept), reinstalls libraries only when they changed, and automatically restores the previous version if the new one does not start cleanly. `--check`, `vX.Y.Z` and `--force` options.

### Changed
- README: installation, updating, relay board ports, and the USB backfeed cause of the boot failures.

### Unchanged
- `tally.js` is identical to v1.1.0.

## v1.1.0 — 2026-12-15

### Added
- **Full tally.** Program and Preview now use the ATEM's own multiviewer tally rules (atem-connection `listVisibleInputs`), so cameras in a transition (mix, dip, wipe, DVE, stinger), in upstream or downstream keyers, in SuperSource boxes, or on M/E 2 when it is used as a source on M/E 1 all show tally. Previously only the sources selected on the M/E 1 Program and Preview buses did.
- **Program overrides Preview** option (default on): a camera on Program keeps its green tally off.
- **Web log size** setting (200 / 500 / 1000 / 2000 lines, default 500).
- **Download log** button: full history from the systemd journal as a text file, falling back to the web log if the journal can't be read.
- **Log every relay write** option for troubleshooting.
- Version number shown in the web UI and the startup log.

### Changed
- Two-column web UI: logs on the left, controls and status on the right. Single column below 800 px wide.
- Compact relay logging: one line per change listing only the relays that changed (e.g. `Relays: B1 ch1 OFF, ch3 ON | B2 ch1 ON`) instead of 16 lines. All 16 relays are still written on every change; only the logging is reduced. Errors are always logged.
- The browser receives the full log once on connect, then only new lines, and reconnects automatically if the tally service restarts.
- Saved option changes apply to the relays immediately.
- The installer adds the service user to the `systemd-journal` group.

### Fixed
- A relay board that is unplugged and reconnected now gets the current tally state straight away instead of staying dark until the next switcher change.
- Startup code reordered so logging can never run before the web server exists (the cause of the earlier startup crash when `config.json` existed).
- The switcher IP is HTML-escaped in the web page.

### Unchanged
- Relay HID command format, persistent device handles, camera/relay mapping and ATEM reconnection.

## v1.0.1 — 2026-12-14

### Fixed
- **ATEM reconnect loop.** The `disconnected` handler started its own reconnect 3 seconds after every disconnect. atem-connection already reconnects automatically, and calling `connect()` on an established session restarts it, which raises another `disconnected` event. After a network blip or a press of **Save** in the web UI, this became a loop that dropped the ATEM connection every few seconds. The manual reconnect has been removed.
- **Saving the switcher IP.** Saving now ignores an empty value, skips reconnecting when the IP is unchanged, and switches to a new IP with a single `connect()` call instead of disconnecting and reconnecting on a timer.

### Added
- MIT license (`LICENSE`). `package.json` now declares `MIT` instead of `ISC`.

### Verified on hardware
- Saving an unchanged IP logs "Switcher IP unchanged" with no disconnect.
- Pulling and reconnecting the ATEM network cable gives one disconnect and one reconnect, with no loop.
- Rebooting with a saved `config.json` loads the config and connects normally.

### Unchanged
- Relay HID command format, persistent device handles, camera/relay mapping and Program/Preview handling.

## v1.0.0 — 2026-12-14
- Initial release.
