// Wake-word daemon manager (server side). The daemon (jarvis/wake/wake_daemon.py: Vosk +
// ffmpeg dshow + global hotkeys) is a singleton on TCP 127.0.0.1:47831. Every plugin instance
// (each has its own VM) either spawns it (the singleton port decides the winner) and/or connects
// to the daemon's event bus to receive JSON event lines and forward them to its windows as
// rpc.jarvis.wake events (the GUI deduplicates by event seq). "Enabled" is persisted on disk so
// a reloaded plugin instance restarts the daemon the user had enabled.
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import net from "node:net"
import { homedir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const JARVIS_DATA =
  process.platform === "win32"
    ? path.join(process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local"), "Jarvis")
    : path.join(homedir(), ".local", "share", "jarvis")
const VOSK_DIR = path.join(JARVIS_DATA, "vosk")
const WAKE_PY = path.join(VOSK_DIR, "venv", "Scripts", "python.exe")
const WAKE_MODEL = path.join(VOSK_DIR, "vosk-model-small-ru-0.22")
const WAKE_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "wake", "wake_daemon.py")
const WAKE_PORT = 47831
const WAKE_ENABLED_FILE = path.join(JARVIS_DATA, "wake", "enabled")
const WAKE_WORD_FILE = path.join(JARVIS_DATA, "wake", "wake-word")
const WAKE_CLAIMS_DIR = path.join(JARVIS_DATA, "wake", "stt-claims")

// Each plugin instance runs in its own VM and receives the same daemon events over the TCP hub.
// Only the first instance to atomically create the claim file transcribes the command audio
// (whisper-server handles requests sequentially, so duplicate jobs multiplied the latency 3-4x).
export function claimWakeCommand(instance: string, seq: number): boolean {
  try {
    mkdirSync(WAKE_CLAIMS_DIR, { recursive: true })
    const safe = String(instance || "x").replace(/[^a-zA-Z0-9_-]/g, "_")
    const file = path.join(WAKE_CLAIMS_DIR, `${safe}-${Number(seq) || 0}.claim`)
    writeFileSync(file, String(process.pid), { flag: "wx" })
    try {
      const now = Date.now()
      for (const name of readdirSync(WAKE_CLAIMS_DIR)) {
        const full = path.join(WAKE_CLAIMS_DIR, name)
        try {
          if (now - statSync(full).mtimeMs > 120000) unlinkSync(full)
        } catch {}
      }
    } catch {}
    return true
  } catch {
    return false
  }
}

type WakeListener = (event: any) => void
type Logger = (line: string) => any

let enabled = false
let proc: any = null
let spawnAt = 0
let socket: net.Socket | null = null
let connecting = false
let timer: any = null
let lastState = "stopped"
let lastError = ""
let log: Logger | null = null
const listeners = new Set<WakeListener>()

function stamp(): string {
  return new Date().toISOString()
}

async function note(message: string) {
  try {
    if (log) await log(`${stamp()} ${message}`)
  } catch {}
}

function persistedEnabled(): boolean {
  try {
    return existsSync(WAKE_ENABLED_FILE)
  } catch {
    return false
  }
}

function persistEnabled(value: boolean) {
  try {
    if (value) {
      mkdirSync(path.dirname(WAKE_ENABLED_FILE), { recursive: true })
      writeFileSync(WAKE_ENABLED_FILE, new Date().toISOString(), "utf8")
    } else if (existsSync(WAKE_ENABLED_FILE)) {
      unlinkSync(WAKE_ENABLED_FILE)
    }
  } catch {}
}

function dispatch(event: any) {
  if (event && event.type === "status") {
    lastState = String(event.state || lastState)
    if (event.error) lastError = String(event.error)
  }
  for (const listener of [...listeners]) {
    try {
      listener(event)
    } catch {}
  }
}

function handleLine(line: string) {
  const trimmed = line.trim()
  if (!trimmed) return
  try {
    dispatch(JSON.parse(trimmed))
  } catch {
    void note(`wake daemon line ? ${trimmed.slice(0, 140)}`)
  }
}

function connectClient() {
  if (socket || connecting || !enabled) return
  connecting = true
  const sock = net.connect(WAKE_PORT, "127.0.0.1")
  let buf = ""
  sock.setEncoding("utf8")
  sock.once("connect", () => {
    connecting = false
    socket = sock
  })
  sock.on("data", (chunk: string) => {
    buf += chunk
    let idx: number
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx)
      buf = buf.slice(idx + 1)
      handleLine(line)
    }
  })
  const drop = () => {
    connecting = false
    if (socket === sock) socket = null
  }
  sock.on("error", drop)
  sock.on("close", drop)
}

function spawnDaemon() {
  if (!enabled || proc) return
  const now = Date.now()
  if (now - spawnAt < 3000) return
  spawnAt = now
  const args = ["-u", WAKE_SCRIPT, "--model", WAKE_MODEL, "--parent-pid", String(process.pid)]
  const child = spawn(WAKE_PY, args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
  })
  proc = child
  void note(`wake daemon spawned pid=${child.pid}`)
  let buf = ""
  let errTail = ""
  child.stdout.on("data", (chunk: Buffer) => {
    buf += chunk.toString("utf8")
    let idx: number
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx)
      buf = buf.slice(idx + 1)
      // Owner path: stdout carries the same lines as the event bus; the bus (or stdout when the
      // socket is not up yet) delivers events. Lost singleton races exit immediately with
      // "already-running" and are ignored (the bus serves the winner's events).
      try {
        const event = JSON.parse(line.trim())
        if (event && event.type === "status") {
          if (event.state === "already-running") return
          lastState = String(event.state || lastState)
          if (event.error) lastError = String(event.error)
          if (!socket) dispatch(event)
        }
      } catch {}
    }
  })
  child.stderr.on("data", (chunk: Buffer) => {
    errTail = (errTail + chunk.toString("utf8")).slice(-600)
  })
  child.once("error", (error: any) => {
    if (proc === child) proc = null
    lastError = String(error?.message || error)
    void note(`wake daemon spawn error ${lastError}`)
    dispatch({ type: "status", state: "error", error: lastError })
  })
  child.once("exit", (code: number | null) => {
    if (proc === child) proc = null
    const detail = errTail.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || ""
    if (code !== 0 || Date.now() - spawnAt > 8000) {
      void note(`wake daemon exited code=${code}${detail ? ` err=${detail.slice(0, 200)}` : ""}`)
    }
  })
}

function ensure() {
  if (!enabled) return
  if (!socket && !connecting) connectClient()
  // If the event bus is unreachable, spawn the daemon (the singleton port makes losers exit 0
  // quickly; their next ensure() reconnects to the winner once it is listening).
  if (!socket && !connecting && !proc) spawnDaemon()
  if (!timer) {
    timer = setInterval(() => {
      if (!enabled) return
      if (!socket && !connecting) {
        connectClient()
        if (!proc) spawnDaemon()
      }
    }, 1000)
    timer.unref?.()
  }
}

function killTree(child: any) {
  if (!child) return
  try {
    if (process.platform === "win32" && child.pid) {
      // venv python.exe is a launcher: kill the whole tree so the real interpreter exits too.
      const tk = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" })
      tk.on("error", () => {
        try {
          child.kill()
        } catch {}
      })
    } else {
      child.kill()
    }
  } catch {}
}

function stop() {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  const sock = socket
  socket = null
  connecting = false
  if (sock) {
    try {
      sock.destroy()
    } catch {}
  }
  const child = proc
  proc = null
  killTree(child)
  if (lastState !== "stopped") {
    lastState = "stopped"
    dispatch({ type: "status", state: "stopped" })
  }
}

export function attachWakeListener(listener: WakeListener, logger?: Logger): () => void {
  listeners.add(listener)
  if (logger && !log) log = logger
  if (listeners.size === 1 && persistedEnabled() && !enabled) {
    enabled = true
    ensure()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      enabled = false
      stop()
      if (log === logger) log = null
    }
  }
}

// Custom wake phrase (1-2 words), hot-reloaded by the running daemon from this file.
// Empty or the default «джарвис» removes the file so the built-in variants apply.
export function setWakeWord(value: string): void {
  try {
    const word = String(value || "").replace(/\s+/g, " ").trim().slice(0, 60)
    const dir = path.dirname(WAKE_WORD_FILE)
    mkdirSync(dir, { recursive: true })
    if (!word || word.toLowerCase() === "джарвис") {
      if (existsSync(WAKE_WORD_FILE)) unlinkSync(WAKE_WORD_FILE)
    } else {
      writeFileSync(WAKE_WORD_FILE, word, "utf8")
    }
  } catch {}
}

export function setWakeEnabled(value: boolean, logger?: Logger): { state: string; error: string } {
  if (logger && !log) log = logger
  enabled = Boolean(value)
  persistEnabled(enabled)
  if (enabled) ensure()
  else stop()
  return { state: lastState, error: lastError }
}

export function wakeState(): { state: string; error: string; running: boolean } {
  return { state: lastState, error: lastError, running: Boolean(proc || socket) }
}
