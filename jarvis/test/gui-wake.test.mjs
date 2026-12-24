// Fake-host GUI test for M3: wake-word events, stop-word barge-in (interrupts, does not turn off),
// voice permission confirmation (once/reject only) and wake-command intents.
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

const guiFile = join(here, "..", "gui", "init.js")
const guiSource = readFileSync(guiFile, "utf8")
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

function collectTexts(node, out = []) {
  if (!node) return out
  if (typeof node === "string") out.push(node)
  if (Array.isArray(node)) {
    for (const item of node) collectTexts(item, out)
    return out
  }
  if (node.content !== undefined) out.push(String(node.content))
  if (node.children) collectTexts(node.children, out)
  return out
}

const settings = {
  vadSilenceMs: 350,
  vadThreshold: 0.006,
  handsFree: true,
  autoResume: true,
  ttsVersion: 2,
  voiceEngine: "silero",
  sileroVoice: "aidar",
  wakeEnabled: true,
}
const rpcCalls = []
const transcripts = []
const captures = []
const ticks = []
const toasts = []
let autoPlay = true
let pendingPlay = null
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
    PlayFileAsync: () => {
      if (autoPlay) return Promise.resolve(true)
      return new Promise((resolve) => {
        pendingPlay = { resolve }
      })
    },
    PlayBytesAsync: async (bytes, mime, opts) => {
      ticks.push({ bytes: String(bytes).slice(0, 12), mime, opts })
      return true
    },
    Stop: () => {
      if (pendingPlay) {
        const p = pendingPlay
        pendingPlay = null
        p.resolve(false)
      }
    },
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
      if (method === "questionReply") return response({ ok: true, resolved: true })
      if (method === "permissionReply") return response({ ok: true })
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
function captionText() {
  const node = slot ? slot.render(view, { sessionId: "ses_gui_test", directory: PROJECT, draft: false }) : null
  if (!node) return ""
  const texts = []
  collectTexts(node, texts)
  return texts.join(" | ")
}

async function waitFor(predicate, timeoutMs = 8000, label = "condition") {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true
    await sleep(30)
  }
  throw new Error("timeout waiting for " + label + "; rpc=" + rpcCalls.map((c) => c.method).join(",") + "; caption=" + captionText())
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

test("wake word, stop-word barge-in, voice permissions and wake intents", { timeout: 60000 }, async () => {
  try {
    captionText()
    currentAgent = "jarvis"
    emitServerEvent("session.agent.selected", { sessionID: "ses_gui_test", agent: "jarvis" })
    await waitFor(() => captures.length >= 1, 4000, "initial capture")
    await waitFor(() => rpcCalls.some((c) => c.method === "wakeControl" && c.input.enabled === true), 2000, "wakeControl true")

    // Wake word: status + wake events; duplicate seq is ignored; capture is cancelled, tick played.
    emitServerEvent("rpc.jarvis.wake", { type: "status", seq: 1, state: "ready", modelMs: 900 })
    emitServerEvent("rpc.jarvis.wake", { type: "wake", seq: 2, text: "джарвис", via: "word" })
    await waitFor(() => ticks.length === 1, 2000, "tick")
    emitServerEvent("rpc.jarvis.wake", { type: "wake", seq: 2, text: "джарвис", via: "word" })
    await sleep(80)
    assert.equal(ticks.length, 1, "duplicate wake seq must be ignored")
    assert.ok(captures[0].cancelled, "GUI capture cancelled on wake")
    assert.match(captionText(), /Слушаю/)

    // Command text from the daemon (server-side whisper): wake word stripped, prompt sent as steer.
    emitServerEvent("rpc.jarvis.wake", { type: "command", seq: 3, text: "Джарвис, какая погода в Москве?", sttMs: 40 })
    await waitFor(() => rpcCalls.some((c) => c.method === "ask"), 2000, "ask rpc")
    const ask = rpcCalls.find((c) => c.method === "ask")
    assert.equal(ask.input.text, "какая погода в Москве?")
    assert.equal(ask.input.voice, true)
    assert.equal(ask.input.delivery, "steer")

    // Agent starts working and speaking; a stop word interrupts speech and the agent (interrupt RPC)
    // without turning Jarvis off.
    autoPlay = false
    emitServerEvent("session.execution.started", { sessionID: "ses_gui_test" })
    emitServerEvent("session.text.delta", { sessionID: "ses_gui_test", delta: "Сейчас проверю прогноз. " })
    await waitFor(() => pendingPlay !== null, 3000, "speaking playback")
    emitServerEvent("rpc.jarvis.wake", { type: "stop", seq: 4, word: "стоп", via: "word", text: "стоп" })
    await waitFor(() => rpcCalls.some((c) => c.method === "interrupt"), 2000, "interrupt rpc on stop word")
    await waitFor(() => /Остановил/.test(captionText()), 2000, "caption Остановил")
    assert.equal(rpcCalls.filter((c) => c.method === "interrupt").length, 1)
    assert.ok(!rpcCalls.some((c) => c.method === "voiceState" && c.input.active === false), "stop word must not deactivate Jarvis")
    assert.ok(!toasts.some((t) => /выключен/i.test(t.b)), "stop word must not turn Jarvis off")
    autoPlay = true
    // Agent mode auto-resumes listening after stopAll (capture #2).
    await waitFor(() => captures.length >= 2, 4000, "auto-resume after stop")

    // Voice permission confirmation: speak request, listen, "да" -> once.
    emitServerEvent("session.execution.started", { sessionID: "ses_gui_test" })
    emitServerEvent("permission.asked", {
      id: "perm_once",
      sessionID: "ses_gui_test",
      action: "shell",
      resources: ["rm -rf temp/old"],
      save: [],
    })
    await waitFor(() => captures.length >= 3, 5000, "permission capture")
    assert.equal(captures[2].maxSeconds, 20)
    const permSynth = rpcCalls.filter((c) => c.method === "synthesize").map((c) => c.input.text)
    assert.ok(permSynth.some((t) => /Запрос разрешения/.test(t)), "permission request is spoken: " + permSynth.slice(-3).join(" | "))
    transcripts.push("да")
    await fireVoice(captures[2], 650)
    await waitFor(() => rpcCalls.some((c) => c.method === "permissionReply"), 5000, "permissionReply once")
    const yes = rpcCalls.find((c) => c.method === "permissionReply").input
    assert.deepEqual({ requestID: yes.requestID, decision: yes.decision }, { requestID: "perm_once", decision: "once" })
    assert.match(captionText(), /Ответ: Да/)

    // Second permission: "нет" -> reject (never "always").
    emitServerEvent("permission.asked", { id: "perm_reject", sessionID: "ses_gui_test", action: "edit", resources: ["big.bin"] })
    await waitFor(() => captures.length >= 4, 6000, "permission capture #2")
    transcripts.push("нет")
    await fireVoice(captures[3], 650)
    await waitFor(() => rpcCalls.some((c) => c.method === "permissionReply" && c.input.requestID === "perm_reject"), 5000, "permissionReply reject")
    const no = rpcCalls.find((c) => c.method === "permissionReply" && c.input.requestID === "perm_reject").input
    assert.equal(no.decision, "reject")
    assert.ok(!rpcCalls.some((c) => c.method === "permissionReply" && c.input.decision === "always"), "voice never sends always")

    // Unrelated permission in another session is ignored (no spoken request).
    const before = rpcCalls.length
    emitServerEvent("permission.asked", { id: "perm_other", sessionID: "ses_other", action: "shell", resources: ["x"] })
    await sleep(150)
    assert.equal(rpcCalls.length, before, "foreign session permission ignored")

    // Finish execution; wake command "выключи джарвиса" turns Jarvis off.
    emitServerEvent("session.execution.succeeded", { sessionID: "ses_gui_test" })
    emitServerEvent("rpc.jarvis.wake", { type: "wake", seq: 6, text: "джарвис", via: "word" })
    await waitFor(() => ticks.length === 2, 2000, "tick #2")
    emitServerEvent("rpc.jarvis.wake", { type: "command", seq: 7, text: "Джарвис, выключи джарвиса", sttMs: 30 })
    await waitFor(() => rpcCalls.some((c) => c.method === "voiceState" && c.input.active === false), 2000, "turnOff after wake command")
    assert.ok(toasts.some((t) => /выключен/i.test(t.b)), "Jarvis off toast")
  } finally {
    dispose()
  }
})
