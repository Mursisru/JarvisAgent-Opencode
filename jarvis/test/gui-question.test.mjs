// Fake-host GUI test: loads jarvis/gui/init.js against mocked Psychoscript services and checks
// the Jarvis agent event flow (agent mode on -> VAD ask -> rpc.jarvis.question -> spoken question
// -> voice answer -> questionReply), plus the double-click turn-off cancel path.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const here = dirname(fileURLToPath(import.meta.url))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const PROJECT = "C:\\Users\\test\\JarvisProject"

globalThis.task = {
  // Unref'd mock timers: pending VAD/caption timers must not keep the test process alive.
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
let capturedSetup = null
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
capturedSetup = mod.exports.setup

function collectTexts(node, out = []) {
  if (!node) return out
  if (typeof node === "string") out.push(node)
  if (Array.isArray(node)) {
    for (const item of node) collectTexts(item, out)
    return out
  }
  if (node.content !== undefined) out.push(String(node.content))
  if (node.children) collectTexts(node.children, out)
  if (node.props && typeof node.props.onPress === "function") out.handlers = (out.handlers || []).concat(node.props.onPress)
  return out
}

function findPressHandler(node) {
  if (!node) return null
  if (node.props && typeof node.props.onPress === "function") return node.props.onPress
  if (node.children) {
    for (const child of node.children) {
      const hit = findPressHandler(child)
      if (hit) return hit
    }
  }
  return null
}

// ---------------------------------------------------------------------------
const settings = { vadSilenceMs: 350, vadThreshold: 0.006, handsFree: true, autoResume: true, ttsVersion: 2, voiceEngine: "silero", sileroVoice: "aidar" }
const rpcCalls = []
const transcripts = ["какой статус проекта", "да"]
const captures = []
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
    Stop: () => {},
    StopSpeaking: () => {},
  },
  Server: {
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
      if (method === "probeLog") return response({ ok: true })
      if (method === "voiceState") return response({ ok: true })
      if (method === "ask") return response({ ok: true })
      if (method === "interrupt") return response({ ok: true })
      if (method === "synthesize") return response({ path: "mock.wav", mime: "audio/wav", ms: 1 })
      if (method === "transcribe") return response({ text: transcripts.shift() ?? "", ms: 10, provider: "mock" })
      if (method === "questionReply") return response({ ok: true, resolved: true })
      return response({ ok: true })
    },
  },
  Toast: { Info() {}, Error() {}, Success() {} },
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

const view = {
  dark: true,
  reducedMotion: false,
  Memo: (_key, _version, build) => build(),
  Handler: (fn) => fn,
}
function renderCaption() {
  return slot ? slot.render(view, { sessionId: "ses_gui_test", directory: PROJECT, draft: false }) : null
}
function captionText() {
  const node = renderCaption()
  if (!node) return ""
  const texts = []
  collectTexts(node, texts)
  return texts.join(" | ")
}

async function fireVoice(handle, ms, level = 0.05) {
  // Let the 350 ms noise calibration pass in silence first: loud calibration raises the VAD floor.
  await sleep(480)
  const started = Date.now()
  while (Date.now() - started < ms) {
    handle.fireLevel(level)
    await sleep(40)
  }
  handle.fireLevel(0)
}

async function waitFor(predicate, timeoutMs = 6000, label = "condition") {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true
    await sleep(40)
  }
  throw new Error("timeout waiting for " + label)
}

test("jarvis question flow: ask -> speak -> listen -> answer -> questionReply", { timeout: 30000 }, async () => {
  try {
  renderCaption()
  // Selecting the jarvis agent turns voice mode on and starts listening.
  currentAgent = "jarvis"
  emitServerEvent("session.agent.selected", { sessionID: "ses_gui_test", agent: "jarvis" })
  await waitFor(() => captures.length >= 1, 4000, "initial capture")
  await waitFor(() => rpcCalls.some((c) => c.method === "voiceState" && c.input.active === true), 2000, "voiceState active")

  // Simulate a spoken command: calibration silence, voice for ~0.75 s, then silence -> VAD auto-send -> ask RPC.
  const mainCapture = captures[0]
  await fireVoice(mainCapture, 750)
  await waitFor(() => rpcCalls.some((c) => c.method === "ask"), 6000, "ask rpc")
  const askCall = rpcCalls.find((c) => c.method === "ask")
  assert.equal(askCall.input.text, "какой статус проекта")
  assert.equal(askCall.input.voice, true)

  // The agent calls jarvis_question -> server emits rpc.jarvis.question.
  emitServerEvent("rpc.jarvis.question", {
    id: "q_test_1",
    sessionID: "ses_gui_test",
    question: "Продолжаем работу?",
    options: [{ label: "Да" }, { label: "Нет" }],
    multiple: false,
    timeoutSec: 30,
  })
  // Question and options are synthesized, then a second capture listens for the answer.
  await waitFor(() => captures.length >= 2, 6000, "question capture")
  const synthCount = rpcCalls.filter((c) => c.method === "synthesize").length
  assert.ok(synthCount >= 2, `expected question + options synthesis, got ${synthCount}`)
  assert.equal(captures[1].maxSeconds, 20)
  assert.match(captionText(), /Слушаю ответ/)

  // Voice answer "да" -> transcribed -> matched to option "Да" -> questionReply RPC.
  await fireVoice(captures[1], 750)
  await waitFor(() => rpcCalls.some((c) => c.method === "questionReply"), 8000, "questionReply rpc")
  const reply = rpcCalls.find((c) => c.method === "questionReply").input
  assert.equal(reply.id, "q_test_1")
  assert.equal(reply.cancelled, false)
  assert.deepEqual(reply.selected, ["Да"])
  assert.equal(reply.answer, "да")
  assert.match(captionText(), /Ответ: Да/)
  } catch (error) {
    console.error("DEBUG rpc methods:", rpcCalls.map((c) => c.method).join(","), "captures:", captures.length, "caption:", captionText())
    throw error
  }
})

test("double-click on captions during a question cancels it and turns Jarvis off", { timeout: 20000 }, async () => {
  try {
  // Still active from the previous test; the agent asks a second question.
  rpcCalls.length = 0
  emitServerEvent("rpc.jarvis.question", {
    id: "q_test_2",
    sessionID: "ses_gui_test",
    question: "Точно выключаем?",
    options: [],
    multiple: false,
    timeoutSec: 30,
  })
  await waitFor(() => captures.length >= 3, 6000, "question capture #2")
  // The question caption is on screen: double click it quickly via the rendered onPress handler.
  const node = renderCaption()
  const onPress = findPressHandler(node)
  assert.ok(onPress, "caption press handler")
  onPress()
  onPress()
  await waitFor(() => rpcCalls.some((c) => c.method === "questionReply" && c.input.id === "q_test_2"), 2000, "cancel reply")
  const reply = rpcCalls.find((c) => c.method === "questionReply").input
  assert.equal(reply.cancelled, true)
  assert.equal(reply.reason, "jarvis-off")
  await waitFor(() => rpcCalls.some((c) => c.method === "voiceState" && c.input.active === false), 2000, "voiceState inactive")
  assert.ok(captures[2].cancelled, "question capture cancelled")
  } finally {
    dispose()
  }
})
