// Parts of a song: the helper measures the sound, this file turns its measurements into names.
export const KINDS = ['intro', 'verse', 'chorus', 'bridge', 'solo', 'break', 'inst', 'drop', 'outro'] as const
export type Kind = typeof KINDS[number]
export type Part = { start: number, end: number, kind: Kind, fixed?: boolean }
export type Measured = { start: number, end: number, sung: number, lift: number, chance: Record<string, number>, like: number[] }

const limit = (value: number) => Math.max(0, Math.min(1, value))
const SUNG = ['verse', 'chorus', 'bridge'], PLAYED = ['solo', 'break', 'inst']
// Below this, two sung parts have little in common. Above the second value they are the same words and melody.
const SIMILAR = 0.4, SAME = 0.85

// The network sometimes mixes up names. Two things are measured separately and correct it:
// how much is really sung in a part, and which earlier part its singing repeats.
export function nameParts(measured: Measured[]): Part[] {
  const scores = measured.map(({ chance, sung }) => {
    const score: Record<string, number> = { ...chance }
    const take = (kinds: string[], keep: number) => kinds.reduce((lost, kind) => { const value = chance[kind] ?? 0; score[kind] = value * keep; return lost + value * (1 - keep) }, 0)
    const unsung = take(SUNG, limit((sung - 0.05) / 0.3)), sungOver = take(PLAYED, limit((0.6 - sung) / 0.4))
    // What a name loses goes to the other group: a chorus nobody sings is an instrumental, a sung solo is a bridge, verse or chorus.
    score.inst += unsung
    const all = SUNG.reduce((sum, kind) => sum + (chance[kind] ?? 0) + 0.01, 0)
    for (const kind of SUNG) score[kind] += sungOver * ((chance[kind] ?? 0) + 0.01) / all
    return score
  })
  // The last part before the silence, without singing, is the outro even when the network only half believes it.
  let last = measured.length - 1
  while (last > 0 && (measured[last].chance.end ?? 0) >= 0.4) last--
  if (last > 0 && measured[last].sung < 0.3) scores[last].outro = (scores[last].outro ?? 0) * 1.5
  const best = (score: Record<string, number>) => Object.keys(score).reduce((a, b) => score[b] > score[a] ? b : a)
  const edge = (index: number) => ['start', 'end', 'intro', 'outro'].includes(best(scores[index]))
  measured.forEach((part, i) => part.like.forEach((like, k) => {
    // A verse comes back with new words. The same words again are more likely a chorus.
    if (like > SAME && !edge(i) && !edge(k)) for (const index of [i, k]) if (!measured[index].like.some((value, other) => value > SAME && other !== k)) scores[index].chorus = (scores[index].chorus ?? 0) + 0.15
  }))
  measured.forEach((part, i) => {
    if (edge(i)) return
    const earlier = part.like.map((like, k) => ({ like, k })).filter(({ like, k }) => like > SIMILAR && !edge(k) && measured[k].sung > 0.3 && part.sung > 0.3)
    const total = earlier.reduce((sum, item) => sum + item.like, 0)
    if (total) for (const kind of Object.keys(scores[i])) scores[i][kind] = (scores[i][kind] + earlier.reduce((sum, { like, k }) => sum + (scores[k][kind] ?? 0) * like / total, 0)) / 2
  })
  // After a quiet passage the drums and bass come in at full strength, mostly without singing. In a climb with several steps it is the last one.
  const drops = measured.map((part, i) => part.lift >= 10 && part.sung < 0.5 && part.start > 25 && ['chorus', ...PLAYED].includes(best(scores[i])))
  const parts = measured.map((part, i) => ({ start: part.start, end: part.end, kind: drops[i] && !drops[i + 1] ? 'drop' : best(scores[i]) }))
  // Silence before and after the song is not a part, and neither is a moment shorter than a second.
  const result: Part[] = []
  for (const part of parts) {
    if (part.kind === 'start' || part.kind === 'end') continue
    if (part.end - part.start < 1) { if (result.length) result.at(-1)!.end = part.end; continue }
    result.push(part as Part)
  }
  return result
}
