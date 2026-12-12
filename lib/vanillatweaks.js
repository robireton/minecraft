import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { getJson } from './http.js'
import { compareGameVersions } from './select.js'

// Vanilla Tweaks publishes its catalogues as JSON but serves every download
// through an ad page, so this only reports: it never downloads.
const SITE = 'https://vanillatweaks.net'
export const PICKER = {
  resourcepacks: `${SITE}/picker/resource-packs/`,
  datapacks: `${SITE}/picker/datapacks/`
}
const PREFIX = { resourcepacks: 'rp', datapacks: 'dp' }
const cache = new Map()

// Vanilla Tweaks groups game versions by their first two parts: '1.21.8' → '1.21'.
export function siteVersion (gameVersion) {
  return gameVersion.split('.').slice(0, 2).join('.')
}

// Whether a catalogue's versionName, such as '(MC 1.21-1.21.11)' or '(MC 26.4)',
// includes `gameVersion`. A two-part bound such as '26.4' also covers 26.4.x.
// Catalogues without a versionName are taken to include every version.
export function covers (versionName, gameVersion) {
  const match = /\(MC ([\d.]+)(?:-([\d.]+))?\)/.exec(versionName ?? '')
  if (!match) return true
  const [, from, to = from] = match
  const belowTop = compareGameVersions(gameVersion, to) <= 0 || (to.split('.').length === 2 && siteVersion(gameVersion) === to)
  return compareGameVersions(gameVersion, from) >= 0 && belowTop
}

// Map of pack name → pack for one catalogue ('resourcepacks' or 'datapacks'),
// or undefined when Vanilla Tweaks has nothing for that game version yet.
export async function catalogue (kind, gameVersion) {
  const key = `${kind} ${siteVersion(gameVersion)}`
  if (!cache.has(key)) cache.set(key, load(kind, siteVersion(gameVersion)))
  const found = await cache.get(key)
  return found && covers(found.versionName, gameVersion) ? found.packs : undefined
}

async function load (kind, version) {
  try {
    const { versionName, categories } = await getJson(`${SITE}/assets/resources/json/${version}/${PREFIX[kind]}categories.json`)
    const packs = new Map()
    const walk = list => {
      for (const category of list) {
        for (const pack of category.packs ?? []) packs.set(pack.name, pack)
        walk(category.categories ?? [])
      }
    }
    walk(categories)
    return { versionName, packs }
  } catch (error) {
    if (error.status === 404) return undefined
    throw error
  }
}

// 'more mob heads v2.20.1 (MC 26.3).zip' → { name: 'more mob heads', version: '2.20.1' }
export function parseDatapackName (file) {
  const match = /^(.+) v(\d[\w.]*) \(MC [^)]+\)\.zip$/.exec(path.basename(file))
  return match ? { name: match[1], version: match[2] } : undefined
}

// The pack names in a Vanilla Tweaks resource pack's 'Selected Packs.txt', or
// undefined if `file` is not one.
export async function selectedResourcePacks (file) {
  let text
  try {
    ({ stdout: text } = await promisify(execFile)('unzip', ['-p', file, 'Selected Packs.txt']))
  } catch {
    return undefined
  }
  const lines = text.split(/\r?\n/)
  if (!lines[0]?.startsWith('Vanilla Tweaks Resource Pack')) return undefined
  const start = lines.findIndex(line => line.trim() === 'Packs:')
  if (start < 0) return undefined
  return lines.slice(start + 1).map(line => line.trim()).filter(Boolean)
}

// Compare pack versions such as '2.20.1' and '2.20.2'.
export function compareVersions (a, b) {
  return a.localeCompare(b, 'en', { numeric: true })
}
