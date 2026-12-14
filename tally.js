const { Atem } = require('atem-connection')
const fs = require('fs')
const express = require('express')
const WebSocket = require('ws')

const app = express()
app.use(express.json())

const CONFIG_FILE = require("path").join(__dirname, "config.json")

// =====================================================
// LOGGING
// =====================================================
let logs = []

function log(msg) {
    const line = `[${new Date().toLocaleTimeString()}] ${msg}`
    console.log(line)
    logs.push(line)
    if (logs.length > 200) logs.shift()
    broadcast()
}

// =====================================================
// CONFIG
// =====================================================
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


function saveConfig() {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2))
    log("Config saved")
}

// =====================================================
// RELAYS
// =====================================================
let relayFD = {}

function getRelayFD(path) {
    try {
        if (!relayFD[path]) {
            relayFD[path] = fs.openSync(path, 'w')
            log(`Opened ${path}`)
        }
        return relayFD[path]
    } catch (err) {
        log(`Failed to open ${path}`)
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

        log(`${state ? "ON" : "OFF"} ${path} ch${channel}`)
    } catch (err) {
        log(`Relay write failed: ${path}`)
        delete relayFD[path]
    }
}

function relayOn(path, channel) {
    relayWrite(path, true, channel)
}

function relayOff(path, channel) {
    relayWrite(path, false, channel)
}

// =====================================================
// DEVICE STATUS
// =====================================================
let deviceStatus = {
    "/dev/relay_board_1": false,
    "/dev/relay_board_2": false
}

function checkDevices() {
    for (const path in deviceStatus) {
        const exists = fs.existsSync(path)

        if (exists !== deviceStatus[path]) {
            deviceStatus[path] = exists
            log(`${path} ${exists ? "connected" : "disconnected"}`)
        }
    }
}

setInterval(checkDevices, 2000)

// =====================================================
// ATEM
// =====================================================
const atem = new Atem()

let atemConnected = false
let program = null
let preview = null
let lastProgram = null
let lastPreview = null

function connectAtem() {
    log("Connecting to ATEM...")
    atem.connect(config.atemIP)
}

atem.on('connected', () => {
    atemConnected = true
    log("Connected to ATEM")
    broadcast()
})

atem.on('disconnected', () => {
    atemConnected = false
    log("ATEM disconnected")
    broadcast()
    // atem-connection reconnects on its own; no manual reconnect here
})

atem.on('stateChanged', (state) => {
    if (!state.video) return

    const newProgram = state.video.mixEffects[0].programInput
    const newPreview = state.video.mixEffects[0].previewInput

    let changed = false

    if (newProgram !== lastProgram) {
        lastProgram = newProgram
        program = newProgram
        log(`Program changed to Camera ${program}`)
        changed = true
    }

    if (newPreview !== lastPreview) {
        lastPreview = newPreview
        preview = newPreview
        log(`Preview changed to Camera ${preview}`)
        changed = true
    }

    if (changed) {
        updateRelays()
        broadcast()
    }
})

// =====================================================
// RELAY UPDATE (PROGRAM + PREVIEW)
// =====================================================
function updateRelays() {
    for (const cam in config.cameras) {
        const c = config.cameras[cam]
        const camNum = parseInt(cam)

        // Program
        if (camNum === program) relayOn(c.path, c.prog)
        else relayOff(c.path, c.prog)

        // Preview
        if (camNum === preview) relayOn(c.path, c.prev)
        else relayOff(c.path, c.prev)
    }
}

// =====================================================
// WEB UI
// =====================================================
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
input,button {
    background:#222;
    color:#fff;
    border:1px solid #444;
    padding:6px;
}
.ok { color:#0f0; }
.bad { color:#f33; }
pre {
    max-height:250px;
    overflow:auto;
}
</style>
</head>
<body>

<h1>Tally System</h1>

<div class="box">
<h3>Switcher</h3>
IP:
<input id="ip" value="${config.atemIP}">
<button onclick="saveIP()">Save</button>
<p>Status: <span id="atem">...</span></p>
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

<div class="box">
<h3>Logs</h3>
<pre id="logs"></pre>
</div>

<script>
const ws = new WebSocket("ws://" + location.host)

ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data)

    document.getElementById("program").innerText = data.program ?? "-"
    document.getElementById("preview").innerText = data.preview ?? "-"

    document.getElementById("atem").innerHTML =
        data.atemConnected
        ? "<span class='ok'>Connected</span>"
        : "<span class='bad'>Disconnected</span>"

    let html = ""
    for (const d in data.deviceStatus) {
        html += d + ": " +
        (data.deviceStatus[d]
            ? "<span class='ok'>Connected</span>"
            : "<span class='bad'>Disconnected</span>") + "<br>"
    }
    document.getElementById("boards").innerHTML = html

    document.getElementById("logs").innerText =
        data.logs.join("\\n")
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

// =====================================================
// SERVER
// =====================================================
const server = app.listen(3000, () => {
    log("Web UI running on port 3000")
})

// =====================================================
// WEBSOCKET
// =====================================================
const wss = new WebSocket.Server({ server })

function broadcast() {
    const data = JSON.stringify({
        logs,
        atemConnected,
        program,
        preview,
        deviceStatus
    })

    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(data)
        }
    })
}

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
