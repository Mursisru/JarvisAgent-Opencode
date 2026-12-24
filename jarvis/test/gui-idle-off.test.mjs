// Fake-host GUI test: after an answer Jarvis keeps listening for idleOffSec; voice cancels the
// timer, silence turns Jarvis off (turnOff, not just stop).
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const here = dirname(fileURLToPath(import.meta.url))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const PROJECT = "C:\\Users\\test\\JarvisProject"

globalThis.task = {
  wait: (sec) =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(1, sec * 1000))
      timer.unref?.()
    }),
  delay: (sec, fn) => {
    const timer = setTimeout(fn, Math.max(1, sec * 1000))
    timer.unref?.()
    return { cancel: () => clearTimeout(timer) }
  },
  defer: (fn) => {
    const timer = setTimeout(fn, 0)
    timer.unref?.()
  },
}

function createSignal() {
  let version = 0
  const conns = new Set()
  return {
    Connect(cb) {
      conns.add(cb)
      return { Connected: true, Disconnect: () => conns.delete(cb) }
    },
    Once() {},
    Wait() {},
    Fire(...args) {
      version++
      for (const cb of [...conns]) cb(...args)
    },
    Version() {
      return version
    },
  }
}

function loadCjs(file, extraRequire) {
  const code = readFileSync(file, "utf8")
  const mod = { exports: {} }
  new Function("require", "module", "exports", code)(extraRequire, mod, mod.exports)
  return mod.exports
}

const guiSource = readFileSync(join(here, "..", "gui", "init.js"), "utf8")
const mod = { exports: {} }
const fakeUi = new Proxy(
  {},
  {
    get: (_, name) => (first, second) => {
      const kind = String(name)
      if (kind === "text") return { kind, content: String(first), props: second || {} }
      return { kind, props: first || {}, children: second }
    },
  },
)
const localRequire = (id) => {
  if (id === "@opencode/plugin") return { defineWindow: (fn) => ({ setup: fn }) }
  if (id === "@opencode/ui") return fakeUi
  if (id.startsWith("./")) return loadCjs(join(here, "..", "gui", id.slice(2)), localRequire)
  throw new Error("unexpected require " + id)
}
new Function("require", "module", "exports", guiSource)(localRequire, mod, mod.exports)
const capturedSetup = mod.exports.setup

const settings = {
  vadSilenceMs: 350,
  vadThreshold: 0.006,
  handsFree: true,
  autoResume: true,
  ttsVersion: 2,
  voiceEngine: "silero",
  sileroVoice: "aidar",
  wakeEnabled: false,
  idleOffSec: 1.5,
}
const rpcCalls = []
const transcripts = ["первый вопрос", "второй вопрос"]
const captures = []
const toasts = []
let currentAgent = "build"
let slot = null
const subscriptions = []

function response(output) {
  return { ok: true, status: 200, json: { output } }
}

const services = {
  Composer: {
    Active: () => true,
    Directory: () => PROJECT,
    Agent: () => currentAgent,
    IsEmpty: () => true,
    TextChanged: createSignal(),
    Submitted: createSignal(),
  },
  Audio: {
    StartCaptureAsync: async (opts) => {
      const listeners = new Set()
      const handle = {
        id: captures.length + 1,
        maxSeconds: opts && opts.maxSeconds,
        cancelled: false,
        Level: {
          Connect(cb) {
            listeners.add(cb)
            return { Connected: true, Disconnect: () => listeners.delete(cb) }
          },
        },
        StopAsync: async () => new Uint8Array([1, 2, 3, 4]),
        Cancel() {
          handle.cancelled = true
        },
        fireLevel(level) {
          for (const cb of [...listeners]) cb(level)
        },
      }
      captures.push(handle)
      return handle
    },
    PlayFileAsync: async () => true,
    PlayBytesAsync: async () => true,
    Stop: () => {},
    StopSpeaking: () => {},
  },
  Server: {
    Connected: createSignal(),
    OnEvent: (prefix) => ({
      Connect(cb) {
        const entry = { prefix, cb }
        subscriptions.push(entry)
        return {
          Connected: true,
          Disconnect() {
            const index = subscriptions.indexOf(entry)
            if (index >= 0) subscriptions.splice(index, 1)
          },
        }
      },
      Once() {},
    }),
    RpcAsync: async (rpcId, method, input) => {
      rpcCalls.push({ method, input })
      if (method === "transcribe") return response({ text: transcripts.shift() ?? "", ms: 10, provider: "mock" })
      if (method === "synthesize") return response({ path: "mock.wav", mime: "audio/wav", ms: 1 })
      return response({ ok: true })
    },
  },
  Toast: {
    Info: (a, b) => toasts.push({ kind: "info", a, b }),
    Error: (a, b) => toasts.push({ kind: "error", a, b }),
    Success: (a, b) => toasts.push({ kind: "success", a, b }),
  },
  App: { Version: "test", ReducedMotion: () => false },
  System: { Now: () => Date.now() },
  Console: { Log() {} },
  Store: {
    Value: () => ({
      Get: () => ({ ...settings }),
      Set: (value) => Object.assign(settings, value),
      Version: () => 0,
    }),
  },
  Tabs: { Open() {} },
}

const ctx = {
  contract: "test",
  CreateSignal: createSignal,
  GetService: (name) => services[name],
  AddSlot: (spec) => {
    if (spec.id === "captions") slot = spec
    return { Withdraw() {}, Refresh() {} }
  },
  AddSettingsPage: () => ({ Withdraw() {}, Refresh() {} }),
  AddCommand: () => ({ Withdraw() {}, Refresh() {} }),
}
const dispose = capturedSetup(ctx)

function emitServerEvent(type, data) {
  for (const sub of [...subscriptions]) {
    if (type.startsWith(sub.prefix)) sub.cb({ type, data })
  }
}

const view = { dark: true, reducedMotion: false, Memo: (_k, _v, build) => build(), Handler: (fn) => fn }
function renderCaption() {
  return slot ? slot.render(view, { sessionId: "ses_idle_test", directory: PROJECT, draft: false }) : null
}

async function waitFor(predicate, timeoutMs = 8000, label = "condition") {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true
    await sleep(30)
  }
  throw new Error("timeout waiting for " + label + "; rpc=" + rpcCalls.map((c) => c.method).join(","))
}

async function fireVoice(handle, ms = 700, level = 0.05) {
  await sleep(480)
  const started = Date.now()
  while (Date.now() - started < ms) {
    handle.fireLevel(level)
    await sleep(40)
  }
  handle.fireLevel(0)
}

function finishAnswer(sessionID, text) {
  emitServerEvent("session.execution.started", { sessionID })
  emitServerEvent("session.text.delta", { sessionID, delta: text })
  emitServerEvent("session.text.ended", { sessionID })
  emitServerEvent("session.execution.succeeded", { sessionID })
}

test("idle auto-off: voice cancels the timer, silence turns Jarvis off", { timeout: 40000 }, async () => {
  try {
    renderCaption()
    currentAgent = "jarvis"
    emitServerEvent("session.agent.selected", { sessionID: "ses_idle_test", agent: "jarvis" })
    await waitFor(() => captures.length >= 1, 4000, "initial capture")

    // First question by voice -> answer -> auto-resume listening with idle timer.
    await fireVoice(captures[0], 700)
    await waitFor(() => rpcCalls.some((c) => c.method === "ask"), 6000, "ask #1")
    finishAnswer("ses_idle_test", "Ответ первый.")
    await waitFor(() => captures.length >= 2, 6000, "auto-resume capture #2")

    // User speaks within idleOffSec: the timer is cancelled, the question is sent, no turn-off.
    await fireVoice(captures[1], 700)
    await waitFor(() => rpcCalls.filter((c) => c.method === "ask").length >= 2, 6000, "ask #2")
    const asks = rpcCalls.filter((c) => c.method === "ask")
    assert.equal(asks[1].input.text, "второй вопрос")
    await sleep(1700)
    assert.ok(!rpcCalls.some((c) => c.method === "voiceState" && c.input.active === false), "voice must cancel idle auto-off")
    assert.ok(!toasts.some((t) => /выключен/i.test(t.b)), "no turn-off toast when user spoke")

    // Second answer -> auto-resume capture #3; stay silent -> Jarvis turns off.
    finishAnswer("ses_idle_test", "Ответ второй.")
    await waitFor(() => captures.length >= 3, 6000, "auto-resume capture #3")
    await waitFor(() => rpcCalls.some((c) => c.method === "voiceState" && c.input.active === false), 4000, "idle turn-off")
    assert.ok(captures[2].cancelled, "listening capture cancelled on idle turn-off")
    assert.ok(toasts.some((t) => /выключен/i.test(t.b)), "Jarvis off toast after silence")
  } finally {
    dispose()
  }
})
