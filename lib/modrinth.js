import { getJson, request } from './http.js'

const API = 'https://api.modrinth.com/v2'

// Map of sha512 hash → Modrinth version, for the hashes Modrinth recognizes.
export async function versionsByHash (hashes) {
  if (hashes.length === 0) return {}
  const response = await request(`${API}/version_files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hashes, algorithm: 'sha512' })
  })
  return response.json()
}

export async function projectVersions (projectId, { loaders, gameVersions }) {
  const query = new URLSearchParams({
    loaders: JSON.stringify(loaders),
    game_versions: JSON.stringify(gameVersions),
    include_changelog: 'false'
  })
  return getJson(`${API}/project/${projectId}/version?${query}`)
}

// Map of project id → Modrinth project.
export async function projects (ids) {
  if (ids.length === 0) return new Map()
  const list = await getJson(`${API}/projects?${new URLSearchParams({ ids: JSON.stringify(ids) })}`)
  return new Map(list.map(p => [p.id, p]))
}

export function primaryFile (version) {
  return version.files.find(f => f.primary) ?? version.files[0]
}
