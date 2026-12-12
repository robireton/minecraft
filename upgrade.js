import { constants } from 'node:fs'
import { access, cp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { loaderFor, stableGameVersions } from './lib/fabric.js'
import { download } from './lib/http.js'
import { findInstances, identifyContent, runningGameDirs, sha512 } from './lib/instances.js'
import { primaryFile, projects, projectVersions } from './lib/modrinth.js'
import { compareGameVersions, pickBest } from './lib/select.js'
import { catalogue, parseDatapackName, PICKER, selectedResourcePacks } from './lib/vanillatweaks.js'

// Can an instance move to a newer Minecraft? Checks the Fabric loader, every
// Modrinth file, and Vanilla Tweaks packs against the target game version.
// With --create, also makes <root>/<target> as a copy of the instance with each
// Modrinth file swapped for its version for the target.
const USAGE = 'usage: node upgrade.js [--to <game version>] [--create [--force]] [instance ...]'
const HELP = `${USAGE}
With no instance, checks the most recently played one. With no --to, targets the newest stable release.
--create  copy the instance to a new folder named after the target and install the target's Modrinth files
--force   with --create, go ahead even when something is not ready: mods that block are left out`
const ROOT = process.env.MINECRAFT_ROOT ?? path.join(homedir(), 'Minecraft')
const RELEASE = /^\d+(\.\d+)+$/
// Left out of the copy: logs, backups, and Fabric's cache of game-version-specific files.
const NOT_COPIED = new Set(['.fabric', '.mod-updates', 'crash-reports', 'logs'])

const { values: options, positionals: names } = parseArgs({
  options: {
    to: { type: 'string' },
    create: { type: 'boolean' },
    force: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }
  },
  allowPositionals: true
})
if (options.help) {
  console.log(HELP)
  process.exit()
}

function list (heading, lines) {
  if (lines.length === 0) return
  console.log(`\n${heading} (${lines.length})`)
  for (const line of lines.toSorted((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))) console.log(`  ${line}`)
}

function worldCount (items) {
  return items.length > 1 ? ` (${items.length} worlds)` : ''
}

function newestRelease (gameVersions) {
  return gameVersions.filter(v => RELEASE.test(v)).sort(compareGameVersions).at(-1)
}

async function exists (file) {
  return access(file).then(() => true, () => false)
}

// For each Modrinth project (data packs once across worlds): the version to
// use for `target`, or why there is none.
async function checkModrinth (known, target) {
  const groups = [...Map.groupBy(known, item => `${item.kind}\0${item.installed.project_id}`).values()]
  const titles = await projects([...new Set(known.map(item => item.installed.project_id))])
  const result = { ready: [], unstable: [], waiting: [], swaps: [], blocked: [] }
  await Promise.all(groups.map(async items => {
    const [{ installed, loaders }] = items
    const project = titles.get(installed.project_id)
    const name = `${project?.title ?? path.basename(items[0].file)}${worldCount(items)}`
    const candidates = await projectVersions(installed.project_id, { loaders: loaders ?? installed.loaders, gameVersions: [target] })
    const best = pickBest(installed, candidates)
    if (best) {
      if (best.id === installed.id) {
        result.ready.push(`${name}: installed ${installed.version_number} already supports ${target}`)
      } else {
        result.ready.push(`${name}: ${best.version_number}${best.version_type === 'release' ? '' : ` (${best.version_type})`}`)
        result.swaps.push({ name, items, version: best })
      }
      return
    }
    result.blocked.push({ name, items })
    if (candidates.length) {
      result.unstable.push(`${name}: ${candidates[0].version_number} (${candidates[0].version_type})`)
    } else {
      const newest = newestRelease(project?.game_versions ?? [])
      result.waiting.push(`${name}${newest ? `: newest supported ${newest}` : ''}`)
    }
  }))
  return result
}

async function checkVanillaTweaks (unknown, target) {
  const result = { lines: [], missing: 0, handled: new Set() }
  for (const item of unknown.filter(i => i.kind === 'resourcepack')) {
    const selected = await selectedResourcePacks(item.file)
    if (!selected) continue
    result.handled.add(item)
    const available = await catalogue('resourcepacks', target)
    const file = path.basename(item.file)
    if (!available) {
      result.lines.push(`${file}: Vanilla Tweaks has no resource packs for ${target} yet`)
      result.missing += selected.length
      continue
    }
    const missing = selected.filter(name => !available.has(name))
    result.missing += missing.length
    result.lines.push(missing.length
      ? `${file}: ${missing.length} of ${selected.length} packs not available for ${target}: ${missing.join(', ')}`
      : `${file}: all ${selected.length} packs available for ${target}; rebuild by dropping this zip on ${PICKER.resourcepacks}`)
  }

  const datapacks = unknown.flatMap(item => {
    const pack = item.kind === 'datapack' && parseDatapackName(item.file)
    return pack ? [{ ...pack, item }] : []
  })
  if (datapacks.length === 0) return result
  for (const { item } of datapacks) result.handled.add(item)
  const available = await catalogue('datapacks', target)
  const byName = Map.groupBy(datapacks, p => p.name)
  if (!available) {
    result.lines.push(`data packs: Vanilla Tweaks has none for ${target} yet (${[...byName.keys()].join(', ')})`)
    result.missing += byName.size
    return result
  }
  const ready = []
  for (const [name, packs] of byName) {
    const pack = available.get(name)
    if (pack) {
      ready.push(`${name} ${pack.version}${worldCount(packs)}`)
    } else {
      result.lines.push(`data pack ${name}${worldCount(packs)}: not available for ${target}`)
      result.missing++
    }
  }
  if (ready.length) result.lines.push(`data packs available for ${target} at ${PICKER.datapacks}: ${ready.join(', ')}`)
  return result
}

async function checkInstance (instance, target) {
  console.log(`\n=== ${instance.name}: ${instance.gameVersion} → ${target}`)
  const loader = await loaderFor(target)
  console.log(loader ? `Fabric loader ${loader} supports ${target}` : `No Fabric loader for ${target} yet`)

  const content = await identifyContent(instance)
  const modrinth = await checkModrinth(content.filter(item => item.installed), target)
  const unknown = content.filter(item => !item.installed)
  const vanillaTweaks = await checkVanillaTweaks(unknown, target)
  const others = Map.groupBy(unknown.filter(item => !vanillaTweaks.handled.has(item)), item => item.kind === 'datapack' ? path.basename(item.file) : path.relative(instance.dir, item.file))

  list('Ready on Modrinth', modrinth.ready)
  list('Only beta or alpha builds (installed one is more stable)', modrinth.unstable)
  list('Waiting on Modrinth', modrinth.waiting)
  list('Vanilla Tweaks', vanillaTweaks.lines)
  list('Not on Modrinth or Vanilla Tweaks: check by hand', [...others].map(([name, items]) => `${name}${worldCount(items)}`))

  const blockers = (loader ? 0 : 1) + modrinth.blocked.length + vanillaTweaks.missing
  console.log(`\n${blockers ? `Not ready: ${blockers} blocking` : 'Ready'}${others.size ? `, ${others.size} unchecked` : ''}`)
  return { loader, blockers, modrinth, vanillaTweaks }
}

// The file in `staging` that corresponds to `file` in the source instance.
function staged (instance, staging, file) {
  return path.join(staging, path.relative(instance.dir, file))
}

// Copy `instance` to <root>/<target> and swap its Modrinth files for the
// target's. Works in a hidden staging folder, renamed into place at the end.
async function create (instance, target, { loader, modrinth, vanillaTweaks }) {
  const destination = path.join(ROOT, target)
  const staging = path.join(ROOT, `.${target}.creating`)
  console.log(`\nCreating ${destination}`)
  await rm(staging, { recursive: true, force: true })
  try {
    // APFS clones: the copy takes no space until one side changes.
    await cp(instance.dir, staging, {
      recursive: true,
      preserveTimestamps: true,
      mode: constants.COPYFILE_FICLONE,
      filter: source => !NOT_COPIED.has(path.relative(instance.dir, source))
    })
    for (const { name, items, version } of modrinth.swaps) {
      const file = primaryFile(version)
      const data = await download(file.url)
      if (sha512(data) !== file.hashes.sha512) throw new Error(`${file.filename} failed its sha512 check`)
      for (const item of items) {
        const old = staged(instance, staging, item.file)
        const replacement = path.join(path.dirname(old), path.basename(file.filename))
        if (replacement !== old && await exists(replacement)) throw new Error(`${name}: ${path.relative(staging, replacement)} already exists`)
        await rm(old)
        await writeFile(replacement, data)
      }
      console.log(`  ${path.basename(items[0].file)} → ${file.filename}${worldCount(items)}`)
    }
    for (const { items } of modrinth.blocked.filter(b => b.items[0].kind === 'mod')) {
      await rm(staged(instance, staging, items[0].file))
      console.log(`  ${path.basename(items[0].file)} left out: nothing for ${target} yet`)
    }
    await rename(staging, destination)
  } catch (error) {
    await rm(staging, { recursive: true, force: true })
    throw error
  }

  const installer = (await readdir(ROOT)).filter(f => /^fabric-installer-.+\.jar$/.test(f)).sort().at(-1)
  console.log(`\nCreated ${destination}. Next:`)
  console.log(`  1. Run the Fabric installer${installer ? ` (${path.join(ROOT, installer)})` : ''} for Minecraft ${target}${loader ? `, loader ${loader}` : ''}.`)
  console.log(`  2. In the launcher, set that profile's game directory to ${destination}.`)
  if (vanillaTweaks.lines.length) console.log('  3. Replace the Vanilla Tweaks packs by hand (see above): the copies are still the old versions.')
  console.log(`Worlds were copied, so the ones in ${instance.dir} stay on ${instance.gameVersion}.`)
}

const target = options.to ?? (await stableGameVersions())[0]
const instances = await findInstances(ROOT)
const unknownNames = names.filter(name => !instances.some(i => i.name === name))
if (unknownNames.length) {
  console.error(`No instance named ${unknownNames.join(', ')} in ${ROOT}\n${USAGE}`)
  process.exit(2)
}
const chosen = names.length
  ? instances.filter(i => names.includes(i.name))
  : instances.toSorted((a, b) => b.lastUsed.localeCompare(a.lastUsed)).slice(0, 1)
if (options.create && chosen.length !== 1) {
  console.error(`--create needs exactly one instance\n${USAGE}`)
  process.exit(2)
}

for (const instance of chosen) {
  if (compareGameVersions(instance.gameVersion, target) >= 0) {
    console.log(`${instance.name} is on ${instance.gameVersion}, which is not older than ${target}: nothing to check`)
    continue
  }
  try {
    if (options.create) {
      if (await exists(path.join(ROOT, target))) throw new Error(`${path.join(ROOT, target)} already exists`)
      if ((await runningGameDirs()).has(instance.dir)) throw new Error('Minecraft is running in this instance; quit it first so the worlds are copied whole')
    }
    const result = await checkInstance(instance, target)
    if (!options.create) continue
    if (!result.loader) throw new Error(`not created: no Fabric loader for ${target} yet`)
    if (result.blockers && !options.force) {
      console.log(`\nNot created. Run again with --force to create ${path.join(ROOT, target)} anyway, leaving out mods that block.`)
      continue
    }
    await create(instance, target, result)
  } catch (error) {
    console.error(`${instance.name}: ${error.message}`)
    process.exitCode = 1
  }
}
