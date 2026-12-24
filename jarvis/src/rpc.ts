import { Rpc } from "@opencode/plugin/rpc"

const emptyInput = { type: "object", properties: {}, additionalProperties: false }

export const JarvisRpc = Rpc.define({
  id: "jarvis",
  methods: {
    ping: {
      input: {
        type: "object",
        properties: { message: { type: "string" } },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          reply: { type: "string" },
          version: { type: "string" },
          pid: { type: "number" },
        },
        required: ["reply", "version", "pid"],
        additionalProperties: false,
      },
    },
    probeLog: {
      input: {
        type: "object",
        properties: { line: { type: "string" } },
        required: ["line"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    sessionEnsure: {
      input: {
        type: "object",
        properties: { title: { type: "string" } },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
    },
    sessionAlive: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { alive: { type: "boolean" } },
        required: ["alive"],
        additionalProperties: false,
      },
    },
    sessionAgent: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { agent: { type: "string" } },
        required: ["agent"],
        additionalProperties: false,
      },
    },
    ask: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          text: { type: "string" },
          delivery: { type: "string", enum: ["steer", "queue"] },
          voice: { type: "boolean" },
        },
        required: ["sessionID", "text"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    interrupt: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    transcribe: {
      input: {
        type: "object",
        properties: {
          audioBase64: { type: "string" },
          mime: { type: "string" },
          language: { type: "string" },
          engine: { type: "string", enum: ["auto", "whisper", "opencode"] },
        },
        required: ["audioBase64"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          text: { type: "string" },
          ms: { type: "number" },
          provider: { type: "string" },
        },
        required: ["text", "ms", "provider"],
        additionalProperties: false,
      },
    },
    synthesize: {
      input: {
        type: "object",
        properties: {
          text: { type: "string" },
          dir: { type: "string" },
          engine: { type: "string", enum: ["auto", "silero", "edge", "winrt", "piper", "edge-en"] },
          voice: { type: "string" },
          rate: { type: "string" },
        },
        required: ["text", "dir"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          path: { type: "string" },
          mime: { type: "string" },
          ms: { type: "number" },
        },
        required: ["path", "mime", "ms"],
        additionalProperties: false,
      },
    },
    speak: {
      input: {
        type: "object",
        properties: {
          text: { type: "string" },
          engine: { type: "string", enum: ["silero", "piper"] },
          voice: { type: "string" },
          dir: { type: "string" },
        },
        required: ["text"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          audioBase64: { type: "string" },
          mime: { type: "string" },
          ms: { type: "number" },
        },
        required: ["audioBase64", "mime", "ms"],
        additionalProperties: false,
      },
    },
    voiceState: {
      input: {
        type: "object",
        properties: {
          active: { type: "boolean" },
          sessionID: { type: "string" },
          client: { type: "string" },
        },
        required: ["active"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    questionReply: {
      input: {
        type: "object",
        properties: {
          id: { type: "string" },
          answer: { type: "string" },
          selected: { type: "array", items: { type: "string" } },
          cancelled: { type: "boolean" },
          reason: { type: "string" },
        },
        required: ["id"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          resolved: { type: "boolean" },
        },
        required: ["ok", "resolved"],
        additionalProperties: false,
      },
    },
    wakeControl: {
      input: {
        type: "object",
        properties: { enabled: { type: "boolean" }, wakeWord: { type: "string" } },
        required: ["enabled"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          state: { type: "string" },
        },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    permissionReply: {
      input: {
        type: "object",
        properties: {
          requestID: { type: "string" },
          decision: { type: "string", enum: ["once", "reject"] },
          message: { type: "string" },
        },
        required: ["requestID", "decision"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    },
  },
  events: {
    wake: {
      schema: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["status", "wake", "stop", "hotkey", "command"] },
          seq: { type: "number" },
          instance: { type: "string" },
          state: { type: "string" },
          text: { type: "string" },
          word: { type: "string" },
          via: { type: "string" },
          action: { type: "string" },
          error: { type: "string" },
          device: { type: "string" },
          modelMs: { type: "number" },
          delay: { type: "number" },
          hotkey: { type: "string" },
          sttMs: { type: "number" },
        },
        required: ["type"],
        additionalProperties: false,
      },
    },
    turnOff: {
      schema: {
        type: "object",
        properties: {
          reason: { type: "string" },
          sessionID: { type: "string" },
        },
        additionalProperties: false,
      },
    },
    newSession: {
      schema: {
        type: "object",
        properties: {
          reason: { type: "string" },
          sessionID: { type: "string" },
        },
        additionalProperties: false,
      },
    },
    question: {
      schema: {
        type: "object",
        properties: {
          id: { type: "string" },
          sessionID: { type: "string" },
          question: { type: "string" },
          header: { type: "string" },
          options: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                description: { type: "string" },
              },
              required: ["label"],
              additionalProperties: false,
            },
          },
          multiple: { type: "boolean" },
          timeoutSec: { type: "number" },
        },
        required: ["id", "sessionID", "question", "options"],
        additionalProperties: false,
      },
    },
  },
})

export { emptyInput }
