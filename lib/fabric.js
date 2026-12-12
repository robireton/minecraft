import { download, getJson, request } from './http.js'

const META = 'https://meta.fabricmc.net/v2'

// Stable Minecraft releases Fabric knows about, newest first.
export async function stableGameVersions () {
  return (await getJson(`${META}/versions/game`)).filter(v => v.stable).map(v => v.version)
}

// The newest stable Fabric loader for `gameVersion`, or undefined if there is none.
export async function loaderFor (gameVersion) {
  try {
    const loaders = await getJson(`${META}/versions/loader/${encodeURIComponent(gameVersion)}`)
    return (loaders.find(l => l.loader.stable) ?? loaders[0])?.loader.version
  } catch (error) {
    if (error.status === 400 || error.status === 404) return undefined
    throw error
  }
}

// The newest stable Fabric installer: { version, url }.
export async function latestInstaller () {
  const installers = await getJson(`${META}/versions/installer`)
  return installers.find(i => i.stable) ?? installers[0]
}

// Download a maven artifact and its published sha512.
export async function downloadVerified (url) {
  const [data, checksum] = await Promise.all([download(url), request(`${url}.sha512`).then(r => r.text())])
  return { data, sha512: checksum.trim().split(/\s/)[0].toLowerCase() }
}
