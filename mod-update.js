import { access, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { downloadVerified, latestInstaller } from './lib/fabric.js'
import { download } from './lib/http.js'
import { findInstances, identifyContent, listEntries, runningGameDirs, sha512 } from './lib/instances.js'
import { primaryFile, projectVersions } from './lib/modrinth.js'
import { pickUpdate } from './lib/select.js'
import { catalogue, compareVersions, parseDatapackName, PICKER } from './lib/vanillatweaks.js'

const ROOT = process.env.MINECRAFT_ROOT ?? path.join(homedir(), 'Minecraft')
const BACKUPS = '.mod-updates'
const BACKUP_DAYS = 30
const INSTALLER = /^fabric-installer-(.+)\.jar$/
const dryRun = process.argv.includes('--dry-run')
const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-')
const versionCache = new Map()

async function exists (file) {
  return access(file).then(() => true, () => false)
}

async function candidatesFor (projectId, loaders, gameVersion) {
  const key = JSON.stringify([projectId, loaders, gameVersion])
  if (!versionCache.has(key)) versionCache.set(key, await projectVersions(projectId, { loaders, gameVersions: [gameVersion] }))
  return versionCache.get(key)
}

// Write `data` as `filename` beside `file`, moving `file` into this run's
// backup folder under `base`.
async function replace (base, file, filename, data) {
  const folder = path.dirname(file)
  const destination = path.join(folder, path.basename(filename))
  if (destination !== file && await exists(destination)) throw new Error(`${filename} already exists`)
  const partial = path.join(folder, `.${path.basename(filename)}.download`)
  try {
    await writeFile(partial, data)
    const backup = path.join(base, BACKUPS, stamp, path.relative(base, file))
    await mkdir(path.dirname(backup), { recursive: true })
    await rename(file, backup)
    await rename(partial, destination)
  } finally {
    await rm(partial, { force: true })
  }
}

// Download a Modrinth file, verify it, and put it where `item` was.
async function install (instance, item, file) {
  const data = await download(file.url)
  if (sha512(data) !== file.hashes.sha512) throw new Error(`${file.filename} failed its sha512 check`)
  await replace(instance.dir, item.file, file.filename, data)
}

async function pruneBackups (base) {
  const dir = path.join(base, BACKUPS)
  const cutoff = Date.now() - BACKUP_DAYS * 24 * 60 * 60 * 1000
  for (const entry of await listEntries(dir)) {
    const backup = path.join(dir, entry.name)
    if ((await stat(backup)).mtimeMs < cutoff) await rm(backup, { recursive: true, force: true })
  }
}

// Vanilla Tweaks data packs with a newer version for this game version. Their
// downloads go through an ad page, so these are only reported.
async function reportVanillaTweaks (instance, content) {
  const datapacks = content.filter(item => item.kind === 'datapack' && !item.installed).flatMap(item => {
    const pack = parseDatapackName(item.file)
    return pack ? [{ ...pack, file: item.file }] : []
  })
  if (datapacks.length === 0) return 0
  const available = await catalogue('datapacks', instance.gameVersion)
  if (!available) return 0
  let count = 0
  for (const items of Map.groupBy(datapacks, p => `${p.name}\0${p.version}`).values()) {
    const [{ name, version }] = items
    const latest = available.get(name)?.version
    if (!latest || compareVersions(latest, version) <= 0) continue
    const worlds = items.map(p => path.basename(path.dirname(path.dirname(p.file))))
    console.log(`${instance.name}: Vanilla Tweaks ${name} ${version} → ${latest} available for ${worlds.join(', ')} (download by hand: ${PICKER.datapacks})`)
    count++
  }
  return count
}

async function updateInstance (instance) {
  const content = await identifyContent(instance)
  const known = content.filter(item => item.installed)
  const summary = { checked: content.length, unknown: content.length - known.length, updated: 0, errors: 0 }

  const byProject = Map.groupBy(known, item => `${path.dirname(item.file)}\0${item.installed.project_id}`)
  for (const items of byProject.values()) {
    const [item] = items
    const name = path.relative(ROOT, item.file)
    if (items.length > 1) {
      console.warn(`${name}: skipped, same project as ${items.slice(1).map(i => path.basename(i.file)).join(', ')}`)
      summary.errors++
      continue
    }
    try {
      const current = item.installed
      const candidates = await candidatesFor(current.project_id, item.loaders ?? current.loaders, instance.gameVersion)
      const update = pickUpdate(current, candidates)
      if (!update) continue
      const file = primaryFile(update)
      console.log(`${name} → ${file.filename} (${update.version_type})`)
      if (!dryRun) await install(instance, item, file)
      summary.updated++
    } catch (error) {
      console.error(`${name}: ${error.message}`)
      summary.errors++
    }
  }
  try {
    summary.handUpdates = await reportVanillaTweaks(instance, content)
  } catch (error) {
    console.error(`${instance.name}: Vanilla Tweaks: ${error.message}`)
    summary.errors++
  }
  return summary
}

// Replace the newest fabric-installer-*.jar in ROOT with Fabric's latest stable
// installer, if it is newer. Does nothing when there is no installer there.
async function updateInstaller () {
  const installed = (await listEntries(ROOT))
    .flatMap(e => e.isFile() && INSTALLER.test(e.name) ? [{ file: path.join(ROOT, e.name), version: INSTALLER.exec(e.name)[1] }] : [])
    .sort((a, b) => compareVersions(b.version, a.version))
  if (installed.length === 0) return
  const latest = await latestInstaller()
  const [current] = installed
  if (compareVersions(latest.version, current.version) <= 0) return
  const filename = path.basename(new URL(latest.url).pathname)
  console.log(`${path.basename(current.file)} → ${filename}`)
  if (dryRun) return
  const { data, sha512: expected } = await downloadVerified(latest.url)
  if (sha512(data) !== expected) throw new Error(`${filename} failed its sha512 check`)
  await replace(ROOT, current.file, filename, data)
}

console.log(`${new Date().toISOString()} updating ${ROOT}${dryRun ? ' (dry run)' : ''}`)
try {
  await updateInstaller()
  if (!dryRun) await pruneBackups(ROOT)
} catch (error) {
  console.error(`Fabric installer: ${error.message}`)
  process.exitCode = 1
}
const running = await runningGameDirs()
for (const instance of await findInstances(ROOT)) {
  if (running.has(instance.dir)) {
    console.log(`${instance.name}: skipped, Minecraft is running`)
    continue
  }
  try {
    const { checked, unknown, updated, handUpdates, errors } = await updateInstance(instance)
    const byHand = handUpdates ? `, ${handUpdates} to update by hand` : ''
    console.log(`${instance.name} (${instance.gameVersion}): ${checked} checked, ${unknown} not on Modrinth, ${updated} ${dryRun ? 'to update' : 'updated'}${byHand}, ${errors} problems`)
    if (errors) process.exitCode = 1
    if (!dryRun) await pruneBackups(instance.dir)
  } catch (error) {
    console.error(`${instance.name}: ${error.message}`)
    process.exitCode = 1
  }
}
