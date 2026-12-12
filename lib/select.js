const STABILITY = { release: 0, beta: 1, alpha: 2 }

// Pick the best of `candidates` for someone running `installed`: the newest
// release, or when there is none, the newest beta or alpha, but only if
// `installed` is at least that unstable.
export function pickBest (installed, candidates) {
  const tolerance = STABILITY[installed.version_type] ?? STABILITY.release
  const newestFirst = candidates.toSorted((a, b) => Date.parse(b.date_published) - Date.parse(a.date_published))
  for (const [type, stability] of Object.entries(STABILITY)) {
    if (stability > tolerance) break
    const found = newestFirst.find(v => v.version_type === type)
    if (found) return found
  }
}

// Pick the version to replace `installed` with, from versions already filtered to
// the right loader and game version: the best one published after `installed`.
// Returns undefined when there is nothing newer.
export function pickUpdate (installed, candidates) {
  const published = Date.parse(installed.date_published)
  return pickBest(installed, candidates.filter(v => v.id !== installed.id && Date.parse(v.date_published) > published))
}

// Compare game versions such as '1.21.8' and '26.4' by their numeric parts.
export function compareGameVersions (a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff) return diff
  }
  return 0
}
