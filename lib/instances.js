import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { versionsByHash } from './modrinth.js'

const LAUNCHER_PROFILES = path.join(homedir(), 'Library', 'Application Support', 'minecraft', 'launcher_profiles.json')
const SKIPPED = new Set(['Archive'])

// Content folders in a game directory, with the Modrinth loaders to look for
// updates under. Shader packs have no single loader, so they keep the installed
// version's loaders.
const KINDS = [
  { kind: 'mod', folder: 'mods', extension: '.jar', loaders: ['fabric'] },
  { kind: 'resourcepack', folder: 'resourcepacks', extension: '.zip', loaders: ['minecraft'] },
  { kind: 'shaderpack', folder: 'shaderpacks', extension: '.zip' }
]

export function sha512 (data) {
  return createHash('sha512').update(data).digest('hex')
}

export async function listEntries (dir) {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

async function readProfiles () {
  try {
    return Object.values(JSON.parse(await readFile(LAUNCHER_PROFILES, 'utf8')).profiles)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

// 'fabric-loader-0.19.5-26.3' → '26.3'
function gameVersionOf (versionId) {
  return /^fabric-loader-[^-]+-(.+)$/.exec(versionId ?? '')?.[1]
}

// Each game directory under `root`, with its game version taken from the most
// recently used launcher profile that points at it, or else the folder name.
export async function findInstances (root) {
  const profiles = await readProfiles()
  const instances = []
  for (const entry of await listEntries(root)) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue
    const dir = path.join(root, entry.name)
    const [profile] = profiles
      .filter(p => p.gameDir && path.resolve(p.gameDir) === dir)
      .sort((a, b) => (b.lastUsed ?? '').localeCompare(a.lastUsed ?? ''))
    instances.push({ name: entry.name, dir, gameVersion: gameVersionOf(profile?.lastVersionId) ?? entry.name, lastUsed: profile?.lastUsed ?? '' })
  }
  return instances
}

async function listFiles (dir, extension) {
  return (await listEntries(dir))
    .filter(e => e.isFile() && !e.name.startsWith('.') && e.name.toLowerCase().endsWith(extension))
    .map(e => path.join(dir, e.name))
}

// Every mod, resource pack, shader pack and world data pack in an instance.
export async function findContent (instance) {
  const content = []
  for (const { kind, folder, extension, loaders } of KINDS) {
    for (const file of await listFiles(path.join(instance.dir, folder), extension)) content.push({ kind, file, loaders })
  }
  const saves = path.join(instance.dir, 'saves')
  for (const world of await listEntries(saves)) {
    if (!world.isDirectory()) continue
    for (const file of await listFiles(path.join(saves, world.name, 'datapacks'), '.zip')) content.push({ kind: 'datapack', file, loaders: ['datapack'] })
  }
  return content
}

// findContent, with each item's sha512 `hash` and, when Modrinth recognizes
// the file, its Modrinth version as `installed`.
export async function identifyContent (instance) {
  const content = await findContent(instance)
  for (const item of content) item.hash = sha512(await readFile(item.file))
  const versions = await versionsByHash(content.map(item => item.hash))
  for (const item of content) item.installed = versions[item.hash]
  return content
}

// Game directories of running Minecraft clients, from their --gameDir argument.
export async function runningGameDirs () {
  const { stdout } = await promisify(execFile)('ps', ['-Aww', '-o', 'command='])
  return new Set(stdout.split('\n').flatMap(line => {
    const match = /--gameDir (.+?)(?= --|$)/.exec(line)
    return match ? [path.resolve(match[1])] : []
  }))
}
