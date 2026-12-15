const { Atem } = require('atem-connection')
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const express = require('express')
const WebSocket = require('ws')

const VERSION = require('./package.json').version

const app = express()
app.use(express.json())

const CONFIG_FILE = path.join(__dirname, "config.json")

// =====================================================
// SHARED STATE
// Declared first so logging/broadcasting is safe at any point during startup.
// =====================================================
let wss = null
let atemConnected = false
let program = null          // all inputs visible on Program (sorted)
let preview = null          // all inputs visible on Preview (sorted)
let lastProgram = null
let lastPreview = null

let deviceStatus = {
    "/dev/relay_board_1": false,
    "/dev/relay_board_2": false
}

// =====================================================
// CONFIG
// =====================================================
const LOG_SIZES = [200, 500, 1000, 2000]
const DEFAULT_LOG_SIZE = 500

let config = {
    atemIP: "192.168.1.100",
    cameras: {
        1: { path: "/dev/relay_board_1", prog: 1, prev: 2 },
        2: { path: "/dev/relay_board_1", prog: 3, prev: 4 },
        3: { path: "/dev/relay_board_1", prog: 5, prev: 6 },
        4: { path: "/dev/relay_board_1", prog: 7, prev: 8 },

        5: { path: "/dev/relay_board_2", prog: 1, prev: 2 },
        6: { path: "/dev/relay_board_2", prog: 3, prev: 4 },
        7: { path: "/dev/relay_board_2", prog: 5, prev: 6 },
        8: { path: "/dev/relay_board_2", prog: 7, prev: 8 }
    }
}

// "Program overrides Preview": when a camera is on Program, keep its green tally off.
// Missing from config.json = on.
function programWins() {
    return config.programOverridesPreview !== false
}

// Number of log lines kept for the web UI (the full history is in the systemd journal)
function logLimit() {
    return LOG_SIZES.includes(config.logLines) ? config.logLines : DEFAULT_LOG_SIZE
}

// Log every individual relay write (troubleshooting). Off = one line per change.
function verboseRelayLog() {
    return config.verboseRelayLog === true
}

function saveConfig() {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2))
    log("Config saved")
}

// =====================================================
// LOGGING
// =====================================================
let logs = []

function log(msg) {
    const line = `[${new Date().toLocaleTimeString()}] ${msg}`
    console.log(line)
    logs.push(line)
    while (logs.length > logLimit()) logs.shift()
    send({ type: "log", line })
}

// =====================================================
// RELAYS
// =====================================================
let relayFD = {}
let relayState = {}       // path -> { channel: true/false } last successful write
let relayChanges = null   // collects changes during updateRelays()

function boardLabel(p) {
    const m = String(p).match(/(\d+)$/)
    return m ? "B" + m[1] : p
}

function forgetBoard(p) {
    if (relayFD[p] !== undefined) {
        try { fs.closeSync(relayFD[p]) } catch {}
    }
    delete relayFD[p]
    delete relayState[p]
}

function getRelayFD(path) {
    try {
        if (!relayFD[path]) {
            relayFD[path] = fs.openSync(path, 'w')
            log(`Opened ${path}`)
        }
        return relayFD[path]
    } catch (err) {
        log(`Failed to open ${path}`)
        delete relayState[path]
        return null
    }
}

function relayWrite(path, state, channel) {
    try {
        const fd = getRelayFD(path)
        if (!fd) return

        const buf = Buffer.alloc(8, 0)
        buf[1] = state ? 0xFF : 0xFD
        buf[2] = channel

        fs.writeSync(fd, buf)

        if (verboseRelayLog()) log(`${state ? "ON" : "OFF"} ${path} ch${channel}`)

        const known = relayState[path] || (relayState[path] = {})
        if (known[channel] !== state) {
            known[channel] = state
            if (relayChanges) relayChanges.push({ path, channel, state })
        }
    } catch (err) {
        log(`Relay write failed: ${path} ch${channel}`)
        forgetBoard(path)
    }
}

function relayOn(path, channel) {
    relayWrite(path, true, channel)
}

function relayOff(path, channel) {
    relayWrite(path, false, channel)
}

function logRelayChanges(changes) {
    if (!changes.length) return
    const byBoard = {}
    for (const c of changes) {
        const b = boardLabel(c.path)
        ;(byBoard[b] = byBoard[b] || []).push(`ch${c.channel} ${c.state ? "ON" : "OFF"}`)
    }
    log("Relays: " + Object.keys(byBoard).map(b => `${b} ${byBoard[b].join(", ")}`).join(" | "))
}

// =====================================================
// DEVICE STATUS
// =====================================================
function checkDevices() {
    for (const path in deviceStatus) {
        const exists = fs.existsSync(path)

        if (exists !== deviceStatus[path]) {
            deviceStatus[path] = exists
            log(`${path} ${exists ? "connected" : "disconnected"}`)

            if (!exists) {
                forgetBoard(path)
            } else if (Array.isArray(program) && Array.isArray(preview)) {
                // Board came back: re-send the current tally state straight away
                updateRelays()
            }
            sendState()
        }
    }
}

setInterval(checkDevices, 2000)

// =====================================================
// ATEM
// =====================================================
const atem = new Atem()

function connectAtem() {
    log("Connecting to ATEM...")
    atem.connect(config.atemIP)
}

atem.on('connected', () => {
    atemConnected = true
    log("Connected to ATEM")
    sendState()
})

atem.on('disconnected', () => {
    atemConnected = false
    log("ATEM disconnected")
    sendState()
    // atem-connection reconnects on its own; no manual reconnect here
})

// Full tally: uses the ATEM's own multiviewer tally rules, so transitions,
// upstream/downstream keyers, SuperSource and M/E 2 fed into M/E 1 all count.
const TALLY_ME = 0   // M/E 1 = program output

atem.on('stateChanged', (state) => {
    if (!state.video) return

    const newProgram = atem.listVisibleInputs('program', TALLY_ME).sort((a, b) => a - b)
    const newPreview = atem.listVisibleInputs('preview', TALLY_ME).sort((a, b) => a - b)

    let changed = false

    if (newProgram.join(",") !== lastProgram) {
        lastProgram = newProgram.join(",")
        program = newProgram
        log(`Program: ${program.join(", ") || "none"}`)
        changed = true
    }

    if (newPreview.join(",") !== lastPreview) {
        lastPreview = newPreview.join(",")
        preview = newPreview
        log(`Preview: ${preview.join(", ") || "none"}`)
        changed = true
    }

    if (changed) {
        updateRelays()
        sendState()
    }
})

// =====================================================
// RELAY UPDATE (PROGRAM + PREVIEW)
// Every relay is written on every update; only the log is reduced to changes.
// =====================================================
function updateRelays() {
    relayChanges = []

    for (const cam in config.cameras) {
        const c = config.cameras[cam]
        const camNum = parseInt(cam)

        const onProgram = program.includes(camNum)
        const onPreview = preview.includes(camNum) && !(programWins() && onProgram)

        // Program
        if (onProgram) relayOn(c.path, c.prog)
        else relayOff(c.path, c.prog)

        // Preview
        if (onPreview) relayOn(c.path, c.prev)
        else relayOff(c.path, c.prev)
    }

    const changes = relayChanges
    relayChanges = null
    if (!verboseRelayLog()) logRelayChanges(changes)
}

// =====================================================
// WEB UI
// =====================================================
function escapeHtml(v) {
    return String(v).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]))
}

app.get('/', (req, res) => {
    res.send(`
<html>
<head>
<title>Tally System</title>
<style>
body {
    background:#111;
    color:#eee;
    font-family:Arial;
    padding:20px;
}
.box {
    background:#1b1b1b;
    border:1px solid #333;
    border-radius:8px;
    padding:15px;
    margin-bottom:15px;
}
input,button,select,.btn {
    background:#222;
    color:#fff;
    border:1px solid #444;
    padding:6px;
    font-size:13px;
}
.btn { text-decoration:none; border-radius:3px; }
.btn:hover, button:hover { background:#2c2c2c; }
.ok { color:#0f0; }
.bad { color:#f33; }
pre {
    max-height:250px;
    overflow:auto;
}
.layout {
    display:grid;
    grid-template-columns:minmax(0, 1fr) 360px;
    gap:15px;
    align-items:start;
}
.layout .box { margin-bottom:0; }
.side {
    display:flex;
    flex-direction:column;
    gap:15px;
}
.logs-box {
    display:flex;
    flex-direction:column;
    height:calc(100vh - 140px);
    min-height:300px;
    box-sizing:border-box;
}
.box h3 { margin-top:0; }
.logs-head {
    display:flex;
    justify-content:space-between;
    align-items:center;
    margin-bottom:10px;
}
.logs-head h3 { margin:0; }
.logs-box pre {
    flex:1;
    max-height:none;
    margin:0;
    font-size:13px;
    white-space:pre-wrap;
    overflow-wrap:anywhere;
}
.opt { margin-top:12px; }
.opt:first-of-type { margin-top:0; }
.divider { border-top:1px solid #333; margin:14px 0 12px 0; }
.hint { color:#888; font-size:0.9em; margin:6px 0 0 0; }
.version { color:#666; font-size:0.8em; font-weight:normal; margin-left:8px; }
@media (max-width: 800px) {
    .layout { grid-template-columns:1fr; }
    .side { order:-1; }
    .logs-box { height:60vh; }
}
</style>
</head>
<body>

<h1>Tally System<span class="version">v${VERSION}</span></h1>

<div class="layout">

<div class="box logs-box">
<div class="logs-head">
<h3>Logs</h3>
<a class="btn" href="/logs/download">Download log</a>
</div>
<pre id="logs"></pre>
</div>

<div class="side">

<div class="box">
<h3>Switcher</h3>
IP:
<input id="ip" value="${escapeHtml(config.atemIP)}">
<button onclick="saveIP()">Save</button>
<p>Status: <span id="atem">...</span></p>
</div>

<div class="box">
<h3>Tally Options</h3>
<div class="opt">
<label><input type="checkbox" id="pgmWins" onchange="saveOptions({programOverridesPreview: this.checked})"> Program overrides Preview</label>
<p class="hint">When a camera is on Program, its green (Preview) tally stays off.</p>
</div>
<div class="divider"></div>
<div class="opt">
Web log size:
<select id="logLines" onchange="saveOptions({logLines: parseInt(this.value)})">
${LOG_SIZES.map(n => `<option value="${n}">${n} lines</option>`).join("")}
</select>
<p class="hint">Lines shown here. Download log gets the full history.</p>
</div>
<div class="opt">
<label><input type="checkbox" id="verbose" onchange="saveOptions({verboseRelayLog: this.checked})"> Log every relay write</label>
<p class="hint">For troubleshooting. Off = one line per change, listing only relays that changed.</p>
</div>
</div>

<div class="box">
<h3>Live Status</h3>
<p>Program: <b id="program">-</b></p>
<p>Preview: <b id="preview">-</b></p>
</div>

<div class="box">
<h3>Relay Boards</h3>
<div id="boards"></div>
</div>

</div>
</div>

<script>
let logLines = []
let logLimit = 500

function renderLogs() {
    const el = document.getElementById("logs")
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30
    el.textContent = logLines.join("\\n")
    if (atBottom) el.scrollTop = el.scrollHeight
}

function applyState(s) {
    const fmt = (v) => (Array.isArray(v) && v.length) ? v.join(", ") : "-"
    document.getElementById("program").innerText = fmt(s.program)
    document.getElementById("preview").innerText = fmt(s.preview)

    document.getElementById("pgmWins").checked = !!s.options.programOverridesPreview
    document.getElementById("verbose").checked = !!s.options.verboseRelayLog
    document.getElementById("logLines").value = String(s.options.logLines)
    logLimit = s.options.logLines

    document.getElementById("atem").innerHTML =
        s.atemConnected
        ? "<span class='ok'>Connected</span>"
        : "<span class='bad'>Disconnected</span>"

    let html = ""
    for (const d in s.deviceStatus) {
        html += d + ": " +
        (s.deviceStatus[d]
            ? "<span class='ok'>Connected</span>"
            : "<span class='bad'>Disconnected</span>") + "<br>"
    }
    document.getElementById("boards").innerHTML = html
}

function connect() {
    const ws = new WebSocket("ws://" + location.host)

    ws.onmessage = (msg) => {
        const data = JSON.parse(msg.data)

        if (data.type === "init") {
            logLines = data.logs
            applyState(data.state)
            renderLogs()
        } else if (data.type === "state") {
            applyState(data.state)
        } else if (data.type === "log") {
            logLines.push(data.line)
            while (logLines.length > logLimit) logLines.shift()
            renderLogs()
        } else if (data.type === "logs") {
            logLines = data.logs
            renderLogs()
        }
    }

    // Tally service restarted or network dropped: keep retrying
    ws.onclose = () => {
        document.getElementById("atem").innerHTML = "<span class='bad'>No connection to tally server</span>"
        setTimeout(connect, 2000)
    }
}
connect()

function saveOptions(opts) {
    fetch('/set-tally-options', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(opts)
    })
}

function saveIP() {
    fetch('/set-ip', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
            ip: document.getElementById('ip').value
        })
    })
}
</script>

</body>
</html>
`)
})

// =====================================================
// WEB API
// =====================================================
app.post('/set-tally-options', (req, res) => {
    const b = req.body || {}
    const has = (k) => Object.prototype.hasOwnProperty.call(b, k)

    if (has('programOverridesPreview') && typeof b.programOverridesPreview !== 'boolean') return res.sendStatus(400)
    if (has('verboseRelayLog') && typeof b.verboseRelayLog !== 'boolean') return res.sendStatus(400)
    if (has('logLines') && !LOG_SIZES.includes(b.logLines)) return res.sendStatus(400)
    if (!has('programOverridesPreview') && !has('verboseRelayLog') && !has('logLines')) return res.sendStatus(400)

    if (has('programOverridesPreview')) {
        config.programOverridesPreview = b.programOverridesPreview
        log(`Program overrides Preview: ${config.programOverridesPreview ? "on" : "off"}`)
        if (Array.isArray(program) && Array.isArray(preview)) updateRelays()
    }
    if (has('verboseRelayLog')) {
        config.verboseRelayLog = b.verboseRelayLog
        log(`Log every relay write: ${config.verboseRelayLog ? "on" : "off"}`)
    }
    if (has('logLines')) {
        config.logLines = b.logLines
        log(`Web log size: ${config.logLines} lines`)
        while (logs.length > logLimit()) logs.shift()
        send({ type: "logs", logs })
    }

    saveConfig()
    sendState()
    res.sendStatus(200)
})

app.post('/set-ip', (req, res) => {
    const newIP = String(req.body.ip || "").trim()
    if (!newIP) return res.sendStatus(400)

    if (newIP === config.atemIP) {
        log("Switcher IP unchanged")
        return res.sendStatus(200)
    }

    config.atemIP = newIP
    saveConfig()
    connectAtem()   // connect() restarts the session on the new IP

    res.sendStatus(200)
})

// Full history from the systemd journal; falls back to the in-memory log.
app.get('/logs/download', (req, res) => {
    const now = new Date()
    const pad = (n) => String(n).padStart(2, "0")
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`

    res.setHeader("Content-Type", "text/plain; charset=utf-8")
    res.setHeader("Content-Disposition", `attachment; filename="tally-log-${stamp}.txt"`)
    res.write(`ATEM USB Tally v${VERSION} log, downloaded ${now.toString()}\n`)
    res.write(`Source: systemd journal (journalctl -u tally), full history\n\n`)

    let bytes = 0
    let finished = false
    const finish = (problem) => {
        if (finished) return
        finished = true
        if (problem || bytes === 0) {
            res.write(`\n[Journal not available${problem ? ": " + problem : ""}. Showing the web log instead.]\n\n`)
            res.write(logs.join("\n") + "\n")
        }
        res.end()
    }

    let j
    try {
        j = spawn("journalctl", ["-u", "tally", "--no-pager", "-o", "short-iso"])
    } catch (err) {
        return finish(err.message)
    }
    j.stdout.on("data", (d) => { bytes += d.length; res.write(d) })
    j.on("error", (err) => finish(err.message))
    j.on("close", (code) => finish(code === 0 ? null : `journalctl exited with code ${code}`))
    req.on("close", () => { if (!finished) j.kill() })
})

// =====================================================
// SERVER + WEBSOCKET
// =====================================================
const server = app.listen(3000, () => {
    log(`Web UI running on port 3000 (v${VERSION})`)
})

wss = new WebSocket.Server({ server })

function statePayload() {
    return {
        atemConnected,
        program,
        preview,
        deviceStatus,
        options: {
            programOverridesPreview: programWins(),
            verboseRelayLog: verboseRelayLog(),
            logLines: logLimit()
        }
    }
}

function send(obj) {
    if (!wss) return
    const data = JSON.stringify(obj)
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) client.send(data)
    })
}

function sendState() {
    send({ type: "state", state: statePayload() })
}

// New browser: send the whole log once, then only new lines
wss.on('connection', (client) => {
    client.send(JSON.stringify({ type: "init", logs, state: statePayload() }))
})

// =====================================================
// START
// =====================================================
if (fs.existsSync(CONFIG_FILE)) {
    try {
        config = JSON.parse(fs.readFileSync(CONFIG_FILE))
        log("Loaded config file")
    } catch {
        log("Failed to load config file")
    }
}

connectAtem()
checkDevices()
