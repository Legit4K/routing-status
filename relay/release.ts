// Puts the mod itself next to the relay, so that people install it from there: a zip
// with the mod's own files, and the catalogue that names it. A new version in
// plugin.json is what makes Claude Code offer an update.

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

import { zipSync } from 'fflate'

import { RELAY } from '../hooks/relay.ts'

const root = new URL('../', import.meta.url)
const out = new URL('public/', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root))
const json = (path: string) => JSON.parse(read(path).toString()) as Record<string, any>

/** Everything the mod needs, and what its README shows. Nothing else leaves this folder. */
const FILES = [
  '.claude-plugin/plugin.json',
  ...['hooks', 'types'].flatMap(folder => readdirSync(new URL(folder, root)).sort().map(name => `${folder}/${name}`)),
  'README.md',
  'LICENSE',
  'relay/art/avatar-round.svg',
  'relay/art/example.png',
]

const { name, version } = json('.claude-plugin/plugin.json')
// The same date in every zip: the same files always give the same one.
const mtime = new Date(2026, 0, 1)
const zip = zipSync(Object.fromEntries(FILES.map(path => [path, [new Uint8Array(read(path)), { mtime }]])))
const file = `${name}-${version}.zip`
const catalogue = json('.claude-plugin/marketplace.json')
const [plugin] = catalogue.plugins

mkdirSync(out, { recursive: true })
for (const old of readdirSync(out).filter(entry => entry.endsWith('.zip'))) {
  rmSync(new URL(old, out))
}
writeFileSync(new URL(file, out), zip)
// The latest one under a name that stays, for uploading to claude.ai.
writeFileSync(new URL(`${name}.zip`, out), zip)
writeFileSync(
  new URL('marketplace.json', out),
  `${JSON.stringify(
    {
      ...catalogue,
      plugins: [
        {
          ...plugin,
          version,
          source: { source: 'archive', url: `${RELAY}/${file}`, sha256: createHash('sha256').update(zip).digest('hex') },
        },
      ],
    },
    null,
    2,
  )}\n`,
)
console.log(`${file}: ${FILES.length} files, ${Math.round(zip.length / 1024)} KB`)
