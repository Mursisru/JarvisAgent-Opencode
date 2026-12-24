// Skill catalog for the Jarvis `jarvis_skills` tool: the plugin API's embedded skills plus the
// standard OpenCode skills folders on disk (SKILL.md frontmatter), with a short scan cache.
import { readdir, readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

export type SkillLite = {
  id: string
  name: string
  description: string
  source?: string
}

type CacheEntry = { at: number; skills: SkillLite[] }
const scanCache = new Map<string, CacheEntry>()
const SCAN_TTL_MS = 60_000

export function normSkillText(input: any): string {
  return String(input ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

export function skillDirectories(projectDirectory?: string): string[] {
  const dirs = [path.join(os.homedir(), ".config", "opencode", "skills")]
  if (projectDirectory) {
    dirs.push(path.join(projectDirectory, ".opencode", "skills"))
    dirs.push(path.join(projectDirectory, ".agents", "skills"))
  }
  return dirs
}

export function parseSkillFrontmatter(text: string): { name: string; description: string } {
  const source = String(text || "")
  const match = source.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/)
  const meta = match ? match[1] : ""
  const pick = (key: string) => {
    const found = meta.match(new RegExp(`^${key}:\\s*(.*)$`, "m"))
    if (!found) return ""
    let value = found[1].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    return value.replace(/\\"/g, '"').replace(/\\n/g, " ").trim()
  }
  const name = pick("name")
  let description = pick("description")
  if (!description) {
    const body = match ? source.slice(match[0].length) : source
    const line = body
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find((item) => item && !item.startsWith("#") && !item.startsWith("```"))
    description = line ? line.slice(0, 200) : ""
  }
  return { name, description }
}

export async function scanSkillsDir(dir: string): Promise<SkillLite[]> {
  const now = Date.now()
  const cached = scanCache.get(dir)
  if (cached && now - cached.at < SCAN_TTL_MS) return cached.skills
  let entries: any[] = []
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    scanCache.set(dir, { at: now, skills: [] })
    return []
  }
  entries.sort((a, b) => String(a.name).localeCompare(String(b.name)))
  const dirs = entries.filter((entry) => entry.isDirectory() && !String(entry.name).startsWith("."))
  const skills = await Promise.all(
    dirs.map(async (entry): Promise<SkillLite | null> => {
      let text = ""
      try {
        text = await readFile(path.join(dir, entry.name, "SKILL.md"), "utf8")
      } catch {
        return null
      }
      const meta = parseSkillFrontmatter(text)
      return {
        id: String(entry.name),
        name: meta.name || String(entry.name),
        description: meta.description || "",
        source: "disk",
      }
    }),
  )
  const list = skills.filter((skill): skill is SkillLite => Boolean(skill))
  scanCache.set(dir, { at: now, skills: list })
  return list
}

export async function collectSkills(embedded: any, projectDirectory?: string): Promise<SkillLite[]> {
  const byName = new Map<string, SkillLite>()
  const embeddedList = Array.isArray(embedded?.data) ? embedded.data : Array.isArray(embedded) ? embedded : []
  for (const item of embeddedList) {
    const name = String(item?.name || item?.id || "").trim()
    if (!name) continue
    byName.set(name, {
      id: String(item.id || name),
      name,
      description: String(item.description || ""),
      source: "embedded",
    })
  }
  const dirs = skillDirectories(projectDirectory)
  const scanned = await Promise.all(dirs.map((dir) => scanSkillsDir(dir)))
  for (const list of scanned) {
    for (const skill of list) {
      const existing = byName.get(skill.name)
      if (!existing) byName.set(skill.name, skill)
      else if (!existing.description && skill.description) byName.set(skill.name, { ...existing, description: skill.description })
    }
  }
  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name))
}

export function searchSkills(
  skills: ReadonlyArray<SkillLite>,
  query: string,
  limit = 20,
): { matches: SkillLite[]; total: number } {
  const q = normSkillText(query)
  if (!q) return { matches: skills.slice(0, limit), total: skills.length }
  const tokens = q.split(" ").filter(Boolean)
  const hitIn = (haystack: string, token: string) => haystack.includes(token) || (token.length >= 5 && haystack.includes(token.slice(0, 5)))
  const scored: Array<{ skill: SkillLite; score: number }> = []
  for (const skill of skills) {
    const name = normSkillText(`${skill.name} ${skill.id}`)
    const description = normSkillText(skill.description)
    let hits = 0
    let nameHits = 0
    for (const token of tokens) {
      if (hitIn(name, token)) {
        hits++
        nameHits++
      } else if (hitIn(description, token)) {
        hits++
      }
    }
    if (hits !== tokens.length) continue
    let score = nameHits * 20 + hits
    if (name.includes(q)) score += 30
    scored.push({ skill, score })
  }
  scored.sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
  return { matches: scored.slice(0, limit).map((item) => item.skill), total: scored.length }
}
