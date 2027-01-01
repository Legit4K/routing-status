import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

import { unzipSync } from 'fflate'

const at = (path: string) => new URL(`../${path}`, import.meta.url)
const catalogue = JSON.parse(readFileSync(at('public/marketplace.json'), 'utf8'))
const { version } = JSON.parse(readFileSync(at('../.claude-plugin/plugin.json'), 'utf8'))
const [plugin] = catalogue.plugins
const name = `routing-status-${version}.zip`
const zip = readFileSync(at(`public/${name}`))
const files = unzipSync(new Uint8Array(zip))

test('the catalogue points at this version, over https, with its checksum', () => {
  assert.equal(plugin.name, 'routing-status')
  assert.equal(plugin.version, version)
  assert.deepEqual(plugin.source, {
    source: 'archive',
    url: `https://routing-status.voxelbench.workers.dev/${name}`,
    sha256: createHash('sha256').update(zip).digest('hex'),
  })
  assert.deepEqual(readdirSync(at('public')).filter(f => f.endsWith('.zip')).sort(), [name, 'routing-status.zip'])
  assert.ok(readFileSync(at('public/routing-status.zip')).equals(zip))
})

test('the zip holds the mod as Git knows it, and none of the relay', () => {
  const inGit = execFileSync('git', ['ls-files', 'hooks', 'types'], { cwd: at('..'), encoding: 'utf8' }).trim().split('\n')
  const shown = ['relay/art/avatar-round.svg', 'relay/art/example.png']
  assert.deepEqual(Object.keys(files).sort(), ['.claude-plugin/plugin.json', 'LICENSE', 'README.md', ...inGit, ...shown].sort())
  for (const [path, data] of Object.entries(files)) assert.ok(readFileSync(at(`../${path}`)).equals(data), path)
})

test('every picture and file the README links to is in the zip', () => {
  const readme = Buffer.from(files['README.md']!).toString()
  const links = [...readme.matchAll(/(?:src="|\]\()(?!https?:)([^")#]+)/g)].map(m => m[1]!)
  assert.ok(links.length >= 3)
  for (const link of links) assert.ok(link in files, link)
})

test('every file the hooks import is in the zip', () => {
  for (const [path, data] of Object.entries(files).filter(([p]) => p.startsWith('hooks/') && !p.endsWith('.json')))
    for (const [, target] of Buffer.from(data).toString().matchAll(/from '(\.\.?\/[^']+)'/g)) {
      const base = new URL(target!, `file:///${path}`).pathname.slice(1)
      assert.ok(['.ts', '.tsx', '/index.d.ts'].some(end => `${base}${end}` in files), `${path} imports ${target}`)
    }
  assert.ok(existsSync(at('public/base/sheet.json'))) // and the pictures are still there
})
