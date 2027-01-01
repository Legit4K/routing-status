// Draws the alert pictures into public/. A free Cloudflare Worker has too little
// time to draw text, so all of it is done here: the pictures without their ID and
// time, and the letters the relay stamps in (src/stamp.ts).

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { deflateRawSync, deflateSync } from 'node:zlib'

import { drawnModels } from '../src/message.ts'
import { adlerOf, chunk, FILE_HEAD, pack } from '../src/stamp.ts'
import type { Letter, Sheet } from '../src/stamp.ts'
import { BACK, HEIGHT, ID, idStart, INKS, letterSvg, pictureSvg, render, RIGHT, stepOf, TIME, TIME_ZONE, WIDTH } from './pictures.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))

/** Every ink in 42 steps from the background: all the colours a picture has. */
const STEPS = 42
const back = rgb(BACK)
const palette = INKS.flatMap(ink =>
  Array.from({ length: STEPS }, (_, step) =>
    rgb(ink).map((c, i) => Math.round(back[i]! + ((c - back[i]!) * step) / (STEPS - 1))),
  ),
)

const known = new Map<number, number>()

function nearest(r: number, g: number, b: number): number {
  const key = (r << 16) | (g << 8) | b
  let best = known.get(key)

  if (best === undefined) {
    const far = palette.map(([pr, pg, pb]) => (pr! - r) ** 2 + (pg! - g) ** 2 + (pb! - b) ** 2)
    best = far.indexOf(Math.min(...far))
    known.set(key, best)
  }

  return best
}

/** A drawing as palette numbers, in the rows and columns given. */
function indexed(svg: string, x0: number, y0: number, width: number, rows: number): Uint8Array {
  const { pixels } = render(svg)

  return Uint8Array.from({ length: width * rows }, (_, i) => {
    const at = ((y0 + Math.floor(i / width)) * WIDTH + x0 + (i % width)) * 4

    return nearest(pixels[at]!, pixels[at + 1]!, pixels[at + 2]!)
  })
}

/** The picture as a PNG stores it: each row after a byte that says "no filter". */
function rowsOf(svg: string): Uint8Array {
  const flat = indexed(svg, 0, 0, WIDTH, HEIGHT)
  const rows = new Uint8Array((WIDTH + 1) * HEIGHT)

  for (let y = 0; y < HEIGHT; y++) {
    rows.set(flat.subarray(y * WIDTH, (y + 1) * WIDTH), y * (WIDTH + 1) + 1)
  }

  return rows
}

/** The picture in the parts that `src/stamp.ts` puts together. */
function prepared(svg: string): Buffer {
  const rows = rowsOf(svg)
  const part = (from: number, to: number) => rows.subarray(from * (WIDTH + 1), to * (WIDTH + 1))
  const [a, b, c] = [part(0, TIME.top), part(TIME.top + TIME.rows, ID.top), part(ID.top + ID.rows, HEIGHT)]
  const text = [part(TIME.top, TIME.top + TIME.rows), part(ID.top, ID.top + ID.rows)]
  const size = Buffer.alloc(13)
  size.writeUInt32BE(WIDTH)
  size.writeUInt32BE(HEIGHT, 4)
  size.set([8, 3], 8) // 8 bits per pixel, by palette
  const packed = [
    Buffer.concat([
      Buffer.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
      chunk('IHDR', size),
      chunk('PLTE', Buffer.from(palette.flat())),
      chunk('IDAT', Buffer.concat([Buffer.of(0x78, 0xda), pack(a, 9)])),
    ]),
    chunk('IDAT', pack(b, 9)),
    chunk('IDAT', deflateRawSync(c, { level: 9 })),
  ]
  const head = Buffer.alloc(FILE_HEAD)
  const numbers = [...packed.map(p => p.length), ...text.map(t => t.length), ...[a, b, c].map(adlerOf)]
  numbers.forEach((n, i) => head.writeUInt32BE(n, i * 4))

  return Buffer.concat([head, ...packed, ...text])
}

/** The pixels of all letters, one after the other. */
const pixels: Uint8Array[] = []
let length = 0

/** The letters of one line, each cut to the columns it has ink in. */
function lettersOf(line: typeof ID, letters: string): Record<string, Letter> {
  const room = 16
  const columns = 120

  return Object.fromEntries(
    [...new Set(letters)].map(letter => {
      const step = stepOf(line, letter)
      const svg = letterSvg(line, letter, room)
      const ink = [...indexed(svg, 0, 0, columns, HEIGHT).entries()].filter(([, colour]) => colour % STEPS !== 0)

      if (ink.length === 0) {
        return [letter, { step, left: 0, width: 0, at: length }]
      }

      const across = ink.map(([i]) => i % columns)
      const down = ink.map(([i]) => Math.floor(i / columns))
      const [left, right] = [Math.min(...across), Math.max(...across)]

      // The relay copies whole boxes, so none may reach into its neighbour or off its rows.
      if (left < room - 1 || right > room + step || Math.min(...down) < line.top || Math.max(...down) >= line.top + line.rows) {
        throw new Error(`"${letter}" does not stay in its place`)
      }

      const width = right - left + 1
      pixels.push(indexed(svg, left, line.top, width, line.rows))
      length += width * line.rows

      return [letter, { step, left: left - room, width, at: length - width * line.rows }]
    }),
  )
}

/** The word that the header of the web's pictures has more, cut out for the relay to add. */
function webMark(): Sheet['web'] {
  const [without, whole] = [false, true].map(isWeb =>
    indexed(pictureSvg('standard', models[0]!, { isWeb }), 0, 0, WIDTH, HEIGHT),
  ) as [Uint8Array, Uint8Array]
  const more = [...whole.keys()].filter(i => whole[i] !== without[i])
  const across = more.map(i => i % WIDTH)
  const [left, right] = [Math.min(...across), Math.max(...across)]
  const [first, last] = [more[0]!, more.at(-1)!].map(i => Math.floor(i / WIDTH)) as [number, number]

  if (first < TIME.top || last >= TIME.top + TIME.rows) {
    throw new Error(`"Web" takes the rows ${first} to ${last}, the time's are ${TIME.top} to ${TIME.top + TIME.rows - 1}`)
  }

  const width = right - left + 1
  const at = length

  for (let y = TIME.top; y < TIME.top + TIME.rows; y++) {
    pixels.push(whole.subarray(y * WIDTH + left, y * WIDTH + right + 1))
  }

  length += width * TIME.rows

  return { left, width, at }
}

/** The zone's offsets and names over the next 20 years, each from the minute it starts. */
function zoneTable(): Sheet['zone'] {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    timeZoneName: 'short',
  })
  const at = (minute: number): [number, string] => {
    const p = Object.fromEntries(format.formatToParts(minute * 60_000).map(({ type, value }) => [type, value]))
    const there = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!) / 60_000

    return [there - minute, p.timeZoneName!]
  }
  const first = Date.UTC(2026, 0, 1) / 60_000
  const table: Sheet['zone'] = [[first, ...at(first)]]

  for (let day = first; day < first + 20 * 366 * 1440; day += 1440) {
    if (at(day + 1440).join() !== table.at(-1)!.slice(1).join()) {
      let [before, after] = [day, day + 1440]
      while (after - before > 1) {
        const middle = Math.floor((before + after) / 2)
        if (at(middle).join() === table.at(-1)!.slice(1).join()) {
          before = middle
        } else {
          after = middle
        }
      }
      table.push([after, ...at(after)])
    }
  }

  return table
}

// What a time can hold: months, AM and PM, and zones such as EST or GMT+1.
const IN_A_TIME = 'JanFebMarAprMayJunJulAugSepOctNovDecABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ·:+-'
const models = drawnModels()
const nameOf = (model: string) => model.slice('claude-'.length)
const source = ['draw.ts', 'pictures.ts', 'claude.svg', '../src/stamp.ts', '../src/message.ts', '../../hooks/alert.ts'].map(f => readFileSync(here(f), 'utf8'))
const mark = createHash('sha256').update(source.join()).digest('hex')
const isCurrent = () => {
  try {
    return readFileSync(here('../public/.drawn'), 'utf8') === mark
  } catch {
    return false
  }
}

if (!isCurrent()) {
  rmSync(here('../public'), { recursive: true, force: true })

  const sheet: Sheet = {
    width: WIDTH,
    height: HEIGHT,
    id: {
      top: ID.top,
      rows: ID.rows,
      letters: lettersOf(ID, '0123456789abcdef'),
      starts: Object.fromEntries(models.map(model => [nameOf(model), idStart(model)])),
    },
    time: { top: TIME.top, rows: TIME.rows, letters: lettersOf(TIME, IN_A_TIME), end: RIGHT },
    web: webMark(),
    zone: zoneTable(),
  }

  for (const event of ['routed', 'standard'] as const) {
    mkdirSync(here(`../public/base/${event}`), { recursive: true })

    for (const model of models) {
      const file = deflateSync(prepared(pictureSvg(event, model)), { level: 9 })
      writeFileSync(here(`../public/base/${event}/${nameOf(model)}.bin`), file)
    }
  }

  writeFileSync(here('../public/base/sheet.json'), JSON.stringify(sheet))
  writeFileSync(here('../public/base/letters.bin'), Buffer.concat(pixels))
  // Written last: a run that broke off is done again.
  writeFileSync(here('../public/.drawn'), mark)
  console.log(`pictures for ${models.length} models drawn`)
}
