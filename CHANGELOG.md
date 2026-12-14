# Changelog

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
