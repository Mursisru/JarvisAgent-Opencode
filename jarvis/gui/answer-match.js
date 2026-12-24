// Matches a spoken answer (whisper transcript) to Jarvis question options.
// Pure JS, shared by the GUI half and its tests.
"use strict"

function norm(value) {
  return String(value == null ? "" : value)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

function words(value) {
  return norm(value).split(" ").filter(Boolean)
}

// Ordinal hints per option index: first spoken word stems and numeric names.
const ORDINALS = [
  ["перв", "один", "одна", "одно", "1"],
  ["втор", "два", "две", "2"],
  ["трет", "три", "3"],
  ["четверт", "четыре", "4"],
  ["пят", "пять", "5"],
  ["шест", "шесть", "6"],
  ["седьм", "семь", "7"],
  ["восьм", "восемь", "8"],
  ["девят", "девять", "9"],
  ["десят", "десять", "10"],
]

function scoreLabel(transcript, transcriptWords, label) {
  const target = norm(label)
  if (!target) return 0
  const padded = " " + norm(transcript) + " "
  if (padded.includes(" " + target + " ")) return 100 + target.length
  const labelWords = target.split(" ").filter(Boolean)
  if (labelWords.length && labelWords.every((word) => transcriptWords.includes(word))) return 60 + target.length
  // Partial word stem match for inflected Russian forms (e.g. "дизайна" ~ "дизайн").
  let hits = 0
  for (const word of labelWords) {
    if (word.length < 4) continue
    if (transcriptWords.some((spoken) => spoken === word || (spoken.length >= 4 && (spoken.startsWith(word.slice(0, 4)) || word.startsWith(spoken.slice(0, 4)))))) hits++
  }
  if (labelWords.length && hits === labelWords.length) return 40 + target.length
  if (hits > 0) return 10 * hits
  return 0
}

function pickOrdinal(spokenWords, count) {
  for (let index = 0; index < count && index < ORDINALS.length; index++) {
    const hints = ORDINALS[index]
    for (const hint of hints) {
      if (hint.length <= 2) {
        if (spokenWords.includes(hint)) return index
      } else if (spokenWords.some((word) => word.startsWith(hint))) {
        return index
      }
    }
  }
  return -1
}

// Returns { selected: string[], answer: string }. selected holds the original option labels.
function matchAnswer(text, options, multiple) {
  const reply = String(text == null ? "" : text).trim()
  const list = Array.isArray(options) ? options.filter((option) => option && String(option.label || "").trim()) : []
  if (!list.length) return { selected: [], answer: reply }
  const spokenWords = words(reply)
  if (!spokenWords.length) return { selected: [], answer: reply }
  if (multiple) {
    const selected = []
    for (const option of list) {
      const label = String(option.label).trim()
      if (scoreLabel(reply, spokenWords, label) >= 40) selected.push(label)
    }
    if (selected.length) return { selected, answer: reply }
  }
  let bestIndex = -1
  let bestScore = 0
  list.forEach((option, index) => {
    const score = scoreLabel(reply, spokenWords, String(option.label))
    if (score > bestScore) {
      bestScore = score
      bestIndex = index
    }
  })
  if (bestIndex < 0) bestIndex = pickOrdinal(spokenWords, list.length)
  if (bestIndex >= 0) return { selected: [String(list[bestIndex].label).trim()], answer: reply }
  return { selected: [], answer: reply }
}

module.exports = { matchAnswer }
