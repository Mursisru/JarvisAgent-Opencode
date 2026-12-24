// Pure helpers for the Jarvis model / thinking-level tools (no plugin runtime imports).

export type ModelVariant = { id: string }

export type ModelLite = {
  id: string
  providerID: string
  name?: string
  family?: string
  enabled?: boolean
  type?: string
  variants?: ReadonlyArray<ModelVariant>
  experimental?: { defaultVariant?: string }
}

const LEVEL_RANK: Record<string, number> = {
  none: 0,
  off: 0,
  disabled: 0,
  disable: 0,
  minimal: 1,
  min: 1,
  minimum: 1,
  low: 2,
  medium: 3,
  mid: 3,
  high: 4,
  thinking: 4,
  xhigh: 5,
  extra: 5,
  "extra high": 5,
  "extra-high": 5,
  max: 6,
  maximum: 6,
}

export function normText(input: any): string {
  return String(input ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

export function isChatModel(model: ModelLite | null | undefined): boolean {
  if (!model) return false
  if (model.enabled === false) return false
  if (model.type && model.type !== "chat") return false
  return Boolean(model.id && model.providerID)
}

export function variantIds(variants: ReadonlyArray<any> | null | undefined): string[] {
  return (variants || [])
    .map((variant) => String((variant && (variant as any).id) || variant || "").trim())
    .filter(Boolean)
}

export function scoreModel(model: ModelLite, query: string): number {
  const q = normText(query)
  if (!q) return 0
  const name = normText(model.name || "")
  const id = normText(model.id)
  const provider = normText(model.providerID)
  const family = normText(model.family || "")
  const haystack = [name, id, provider, family].join(" ")
  const tokens = q.split(" ").filter(Boolean)
  let score = 0
  if (name === q || id === q || `${name} ${id}`.trim() === q) score += 120
  else if (name.includes(q) || id.includes(q) || `${name} ${id}`.includes(q)) score += 60
  if (!tokens.length) return score
  let hits = 0
  for (const token of tokens) {
    const hit = haystack.includes(token) || (token.length >= 5 && haystack.includes(token.slice(0, 5)))
    if (hit) hits++
  }
  if (hits === tokens.length) score += 40
  else if (hits > 0) score += Math.round((hits / tokens.length) * 20)
  if (provider.includes(q)) score += 10
  return score
}

export function searchModels(models: ReadonlyArray<ModelLite>, query: string): ModelLite[] {
  const list = models.filter(isChatModel)
  const q = normText(query)
  if (!q) return list
  const scored = list
    .map((model) => ({ model, score: scoreModel(model, q) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || String(a.model.name || a.model.id).localeCompare(String(b.model.name || b.model.id)))
  return scored.map((item) => item.model)
}

export type ModelResolution = {
  model?: ModelLite
  candidates: ModelLite[]
  exact: boolean
}

export function resolveModel(
  models: ReadonlyArray<ModelLite>,
  options: { providerID?: string; modelID?: string; query?: string },
): ModelResolution {
  const list = models.filter(isChatModel)
  const providerID = String(options?.providerID || "").trim()
  const modelID = String(options?.modelID || "").trim()
  if (providerID && modelID) {
    const exact = list.find((model) => model.providerID === providerID && model.id === modelID)
    if (exact) return { model: exact, candidates: [exact], exact: true }
    const loose = list.find(
      (model) => model.providerID.toLowerCase() === providerID.toLowerCase() && model.id.toLowerCase() === modelID.toLowerCase(),
    )
    if (loose) return { model: loose, candidates: [loose], exact: true }
    return { model: undefined, candidates: [], exact: false }
  }
  const query = String(options?.query || [providerID, modelID].filter(Boolean).join(" ")).trim()
  if (!query) return { model: undefined, candidates: [], exact: false }
  const scored = list
    .map((model) => ({ model, score: scoreModel(model, query) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
  if (!scored.length) return { model: undefined, candidates: [], exact: false }
  const top = scored[0]
  const second = scored[1]
  const candidates = scored.slice(0, 8).map((item) => item.model)
  if (top.score >= 50 && (!second || top.score > second.score)) {
    return { model: top.model, candidates, exact: false }
  }
  return { model: undefined, candidates, exact: false }
}

export function canonicalLevel(level: string): string {
  const raw = normText(level)
  if (!raw) return ""
  if (["off", "none", "disabled", "disable", "no", "0", "выкл", "выключить", "выключено", "без"].includes(raw)) return "none"
  if (["min", "minimal", "minimum", "минимум", "минимальный", "минимальная", "минимальное"].includes(raw)) return "minimal"
  if (["low", "низкий", "низкая", "низкое", "слабый", "слабая", "быстро", "быстрый", "быстрая"].includes(raw)) return "low"
  if (["medium", "mid", "средний", "средняя", "среднее", "обычный", "нормальный"].includes(raw)) return "medium"
  if (["high", "высокий", "высокая", "высокое", "сильный", "сильная", "глубже"].includes(raw)) return "high"
  if (["xhigh", "extra", "extra high", "очень высокий", "очень", "повышенный"].includes(raw)) return "xhigh"
  if (["max", "maximum", "макс", "максимум", "максимальный", "максимальная", "максимальное"].includes(raw)) return "max"
  if (["default", "по умолчанию", "авто", "auto"].includes(raw)) return "default"
  return raw
}

export type VariantPick = {
  chosen?: string
  exact: boolean
  available: string[]
  note: "exact" | "nearest" | "default" | "no-variants" | "unknown-level"
}

export function pickVariant(variants: ReadonlyArray<any> | null | undefined, level: string): VariantPick {
  const ids = variantIds(variants)
  if (!ids.length) return { chosen: undefined, exact: false, available: ids, note: "no-variants" }
  const raw = normText(level)
  const wanted = canonicalLevel(level)
  const byLower = new Map(ids.map((id) => [id.toLowerCase(), id]))
  if (wanted === "default" || wanted === "auto" || !wanted) {
    return { chosen: undefined, exact: true, available: ids, note: "default" }
  }
  if (byLower.has(wanted)) return { chosen: byLower.get(wanted), exact: true, available: ids, note: "exact" }
  if (byLower.has(raw)) return { chosen: byLower.get(raw), exact: true, available: ids, note: "exact" }
  const target = LEVEL_RANK[wanted] ?? LEVEL_RANK[raw] ?? null
  if (target === null) return { chosen: undefined, exact: false, available: ids, note: "unknown-level" }
  let best: string | undefined
  let bestDist = Infinity
  let bestRank = Infinity
  for (const id of ids) {
    const rank = LEVEL_RANK[id.toLowerCase()]
    if (rank === undefined) continue
    const dist = Math.abs(rank - target)
    if (dist < bestDist || (dist === bestDist && rank < bestRank)) {
      best = id
      bestDist = dist
      bestRank = rank
    }
  }
  if (!best) return { chosen: undefined, exact: false, available: ids, note: "unknown-level" }
  return { chosen: best, exact: false, available: ids, note: "nearest" }
}

// When switching models, keep the current thinking level if the new model supports the same
// variant id, otherwise fall back to the new model's default variant (if it names one).
export function carryVariant(model: ModelLite, currentVariant?: string): { variant?: string; carried: boolean } {
  const ids = variantIds(model?.variants)
  const byLower = new Map(ids.map((id) => [id.toLowerCase(), id]))
  if (currentVariant) {
    const hit = byLower.get(String(currentVariant).toLowerCase())
    if (hit) return { variant: hit, carried: true }
  }
  const def = model?.experimental?.defaultVariant ? byLower.get(String(model.experimental.defaultVariant).toLowerCase()) : undefined
  return { variant: def, carried: false }
}
