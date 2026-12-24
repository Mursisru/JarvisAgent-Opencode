// Unit tests for jarvis/src/model-pick.ts and jarvis/src/skills.ts (pure helpers, Node strips TS types).
import { test } from "node:test"
import assert from "node:assert/strict"
import { carryVariant, isChatModel, pickVariant, resolveModel, searchModels, variantIds } from "../src/model-pick.ts"
import { collectSkills, parseSkillFrontmatter, searchSkills } from "../src/skills.ts"

const models = [
  { id: "deepseek-v4.1-flash", providerID: "opencode-go", name: "DeepSeek V4.1 Flash 1214", enabled: true, type: "chat", variants: [{ id: "low" }, { id: "high" }, { id: "max" }] },
  { id: "deepseek-v4.1-flash-fast", providerID: "opencode-go", name: "DeepSeek V4.1 Flash 1214 Fast", enabled: true, type: "chat", variants: [{ id: "low" }, { id: "high" }, { id: "max" }] },
  { id: "glm-5.3-flash", providerID: "opencode-go", name: "GLM-5.3-Flash", enabled: true, type: "chat", variants: [{ id: "low" }, { id: "high" }, { id: "max" }] },
  { id: "claude-haiku-5-5", providerID: "opencode-go", name: "Claude Haiku 5.5", enabled: true, type: "chat", variants: [{ id: "none" }, { id: "low" }, { id: "medium" }, { id: "high" }, { id: "xhigh" }, { id: "max" }] },
  { id: "kimi-k3.1-pro", providerID: "opencode-go", name: "Kimi K3.1 Pro", enabled: true, type: "chat", variants: [{ id: "low" }, { id: "high" }, { id: "max" }], experimental: { defaultVariant: "max" } },
  { id: "realtime-voice", providerID: "opencode", name: "Realtime", enabled: true, type: "voice", variants: [] },
  { id: "disabled-model", providerID: "opencode", name: "Disabled", enabled: false, type: "chat", variants: [] },
]

test("chat model filter", () => {
  assert.equal(isChatModel(models[0]), true)
  assert.equal(isChatModel(models[5]), false)
  assert.equal(isChatModel(models[6]), false)
})

test("resolve model by exact ids", () => {
  const hit = resolveModel(models, { providerID: "opencode-go", modelID: "claude-haiku-5-5" })
  assert.equal(hit.model?.id, "claude-haiku-5-5")
  assert.equal(hit.exact, true)
  const miss = resolveModel(models, { providerID: "opencode-go", modelID: "nope" })
  assert.equal(miss.model, undefined)
})

test("resolve model by query and ambiguity", () => {
  const hit = resolveModel(models, { query: "glm-5.3-flash" })
  assert.equal(hit.model?.id, "glm-5.3-flash")
  const ambiguous = resolveModel(models, { query: "deepseek" })
  assert.equal(ambiguous.model, undefined)
  assert.ok(ambiguous.candidates.length >= 2)
  const claude = resolveModel(models, { query: "claude haiku 5.5" })
  assert.equal(claude.model?.id, "claude-haiku-5-5")
})

test("search models ignores non-chat", () => {
  const found = searchModels(models, "flash")
  assert.ok(found.length >= 3)
  assert.ok(found.every((model) => model.type === "chat"))
})

test("thinking level mapping", () => {
  const ds = models[0]
  const claude = models[3]
  assert.equal(variantIds(ds.variants).join(","), "low,high,max")
  assert.deepEqual(pickVariant(claude.variants, "off"), { chosen: "none", exact: true, available: ["none", "low", "medium", "high", "xhigh", "max"], note: "exact" })
  assert.equal(pickVariant(ds.variants, "max").chosen, "max")
  // medium is not available on deepseek; nearest tie (low/high) prefers the cheaper lower level.
  const mid = pickVariant(ds.variants, "medium")
  assert.equal(mid.chosen, "low")
  assert.equal(mid.exact, false)
  // none falls back to the lowest available variant.
  assert.equal(pickVariant(ds.variants, "none").chosen, "low")
  assert.equal(pickVariant(ds.variants, "default").note, "default")
  assert.equal(pickVariant([], "high").note, "no-variants")
  assert.equal(pickVariant(ds.variants, "banana").note, "unknown-level")
})

test("carry variant across model switch", () => {
  assert.deepEqual(carryVariant(models[2], "max"), { variant: "max", carried: true })
  // claude has no max? it does; use "none" absent on deepseek -> default/undefined
  assert.deepEqual(carryVariant(models[0], "none"), { variant: undefined, carried: false })
  assert.deepEqual(carryVariant(models[4], "none"), { variant: "max", carried: false })
})

test("skill frontmatter parsing", () => {
  const parsed = parseSkillFrontmatter('---\nname: demo-skill\ndescription: "Помогает с демо-задачами"\n---\n# Demo\nBody')
  assert.equal(parsed.name, "demo-skill")
  assert.equal(parsed.description, "Помогает с демо-задачами")
  const fallback = parseSkillFrontmatter("---\nname: plain\n---\n# Title\nFirst line of body")
  assert.equal(fallback.description, "First line of body")
})

test("skill search with Russian stems", () => {
  const skills = [
    { id: "router-design", name: "router-design", description: "Роутер по теме «Дизайн и фронтенд»: стили, UI/UX, Figma" },
    { id: "design-taste", name: "design-taste", description: "Анти-шаблонный фронтенд-скилл: профессиональные сайты" },
    { id: "git-commit", name: "git-commit", description: "Создание git-коммита по диффу" },
    { id: "android-dev", name: "android-dev", description: "Разработка Android-приложений" },
  ]
  const design = searchSkills(skills, "дизайн", 10)
  assert.equal(design.total, 1)
  assert.equal(design.matches[0].id, "router-design")
  assert.equal(searchSkills(skills, "дизайна", 10).matches[0].id, "router-design")
  assert.equal(searchSkills(skills, "design", 10).matches[0].id, "design-taste")
  assert.equal(searchSkills(skills, "коммит", 10).matches[0].id, "git-commit")
  assert.equal(searchSkills(skills, "android", 10).matches[0].id, "android-dev")
  assert.equal(searchSkills(skills, "", 2).matches.length, 2)
})

test("real skill folders are discovered", async () => {
  const skills = await collectSkills(null)
  assert.ok(skills.length > 100, `expected many skills, got ${skills.length}`)
  assert.ok(skills.every((skill) => skill.name))
})
