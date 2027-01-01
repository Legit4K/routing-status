// The worker in Cloudflare's own local runtime, with a fake Discord behind it.

import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const KEY = 'test-owner-key-0123456789'
export const ROLE = '1366871093997998081'
export const EYES = '<a:EYES:1552856444821311578>'
export const REPORT = { event: 'routed', model: 'claude-opus-5-5', id: 'aaaaaaaaaaaaaaaa', effort: 25, standard: 40 }

export type World = {
  base: string
  /** Messages the channel got, and what Discord answers to the next ones. */
  posts: any[]
  /** How the webhook was called: only ever to post. */
  calls: string[]
  answer: number
  /** Codes Discord gave out → whom they stand for. */
  people: Record<string, { id: string; username: string; global_name?: string | null }>
  /** Discord's tokens that were given back. */
  revoked: string[]
  stop: () => void
}

const listen = async (handler: Parameters<typeof createServer>[1]) => {
  const server = createServer(handler!)
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return { server, port: (server.address() as AddressInfo).port }
}

const textOf = async (req: IncomingMessage) => {
  let text = ''
  for await (const part of req) text += part
  return text
}

export async function start(vars: Record<string, string> = {}): Promise<World> {
  const world: World = { base: '', posts: [], calls: [], answer: 200, people: {}, revoked: [], stop: () => {} }
  const { server, port } = await listen(async (req, res) => {
    const text = await textOf(req)
    const reply = (status: number, body: object) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (req.url!.startsWith('/webhook')) {
      world.calls.push(req.method!)
      if (world.answer === 200) world.posts.push(JSON.parse(text))
      return reply(world.answer, { id: '1' })
    }
    const isApp = req.headers.authorization === `Basic ${btoa('42:app-secret')}`
    const form = new URLSearchParams(text)
    if (req.url === '/oauth2/token') {
      const code = form.get('code') ?? ''
      const isRight = isApp && code in world.people && form.get('redirect_uri') === `${world.base}/connect/callback`
      return isRight ? reply(200, { access_token: `for-${code}` }) : reply(400, { error: 'invalid_grant' })
    }
    if (req.url === '/oauth2/token/revoke' && isApp) {
      world.revoked.push(form.get('token')!)
      return reply(200, {})
    }
    if (req.url === '/users/@me') {
      const person = world.people[(req.headers.authorization ?? '').replace('Bearer for-', '')]
      return person ? reply(200, person) : reply(401, {})
    }
    return reply(404, {})
  })
  const probe = await listen(() => {})
  await new Promise(done => probe.server.close(done))
  world.base = `http://127.0.0.1:${probe.port}`
  const all = {
    DISCORD_WEBHOOK: `http://127.0.0.1:${port}/webhook`,
    DISCORD_API: `http://127.0.0.1:${port}`,
    DISCORD_CLIENT_ID: '42',
    DISCORD_CLIENT_SECRET: 'app-secret',
    OWNER_KEY: KEY,
    ...vars,
  }
  const args = ['wrangler', 'dev', '--ip', '127.0.0.1', '--port', `${probe.port}`, '--inspector-port', '0']
  args.push('--persist-to', mkdtempSync(join(tmpdir(), 'relay-test-')))
  args.push(...Object.entries(all).flatMap(([name, value]) => ['--var', `${name}:${value}`]))
  const relay = spawn('npx', args, {
    stdio: 'ignore',
    detached: true,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' },
  })
  world.stop = () => {
    process.kill(-relay.pid!, 'SIGTERM')
    server.close()
  }
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${world.base}/`).then(() => true, () => false)) return world
    await new Promise(done => setTimeout(done, 200))
  }
  world.stop()
  throw new Error('the relay did not start')
}

/** `ip`: whose address it comes from, since each may only send so much. */
export async function call(world: World, method: string, path: string, headers: Record<string, string>, body?: unknown) {
  const res = await fetch(`${world.base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    redirect: 'manual',
    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
  const text = await res.text()
  return { status: res.status, headers: res.headers, text, body: text.startsWith('{') ? JSON.parse(text) : undefined }
}
