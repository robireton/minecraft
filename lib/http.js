import { setTimeout as sleep } from 'node:timers/promises'

const USER_AGENT = 'robireton/minecraft (github.com/robireton/minecraft)'

// fetch with a User-Agent, retrying twice on 429. Any other failure throws an
// Error carrying the response's `status`.
export async function request (url, options = {}) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { ...options, headers: { 'User-Agent': USER_AGENT, ...options.headers } })
    if (response.ok) return response
    if (response.status === 429 && attempt < 3) {
      await sleep((Number(response.headers.get('x-ratelimit-reset')) || 60) * 1000)
      continue
    }
    const error = new Error(`${options.method ?? 'GET'} ${url} failed: ${response.status} ${response.statusText}`)
    error.status = response.status
    throw error
  }
}

export async function getJson (url) {
  return (await request(url)).json()
}

export async function download (url) {
  const response = await request(url)
  return Buffer.from(await response.arrayBuffer())
}
