// Puts the ID and the time into a picture that was drawn ahead without them
// (art/draw.ts). A free Worker has 10 ms, too little to draw text or to pack a whole
// picture. So a picture is prepared in parts: packed ones, and between them the rows
// that hold text, as plain pixels. Ready-made letters are copied into those, and only
// they are packed here. A new Worker runs loops slowly, so everything per pixel is
// left to built-in functions.

import { constants, crc32, deflateRawSync, deflateSync, inflateSync } from 'node:zlib'

/**
 * One letter: how far it moves the next one, where its ink starts and how wide it is,
 * and where its pixels are in the letters file, as palette numbers row by row.
 */
export type Letter = { step: number; left: number; width: number; at: number }

export type Sheet = {
  width: number
  height: number
  /** The ID's digits, and where the ID starts, by model. */
  id: Line & { starts: Record<string, number> }
  /** The time's letters, and where it ends. */
  time: Line & { end: number }
  /** The word "Web" of the header, in the time's rows: where it starts, and its pixels in the letters file. */
  web: Omit<Letter, 'step'>
  /** The time zone, worked out ahead: from which minute on, how many minutes from UTC, and its name. */
  zone: [from: number, offset: number, name: string][]
}

/** The rows a line of text can touch, and its letters. */
type Line = { top: number; rows: number; letters: Record<string, Letter> }

/** `minute`: since 1970, for the time in the corner; without it there is none. */
export type Wanted = { event: 'routed' | 'standard'; model: string; id: string; minute?: number; isWeb?: boolean }

/** Where each letter of a text goes, from `start` on. */
export function place(text: string, letters: Record<string, Letter>, start: number): { letter: string; x: number }[] {
  let x = start

  return [...text].map(letter => {
    const at = Math.round(x)
    x += letters[letter]?.step ?? 0

    return { letter, x: at }
  })
}

export const lengthOf = (text: string, letters: Record<string, Letter>) =>
  [...text].reduce((sum, letter) => sum + (letters[letter]?.step ?? 0), 0)

type Load = (path: string) => Promise<Response>

/**
 * A prepared file starts with 8 numbers: the lengths of its 3 packed parts and of its
 * 2 text parts, then the checksums of what is in the packed ones. The parts follow,
 * packed ones first; those are whole PNG chunks, the first with the PNG's head.
 */
export const FILE_HEAD = 32

/** A PNG chunk: length, name, data, checksum. */
export function chunk(name: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length)
  out.write(name, 4, 'latin1')
  out.set(data, 8)
  out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8)

  return out
}

/** Rows packed so that more can follow. */
export const pack = (rows: Uint8Array, level: number) =>
  deflateRawSync(rows, { level, finishFlush: constants.Z_SYNC_FLUSH })

/** The packed stream's checksum (Adler-32) of some data: packing ends with it. */
export function adlerOf(data: Uint8Array): number {
  const packed = deflateSync(data, { level: 0 })

  return packed.readUInt32BE(packed.length - 4)
}

const BASE = 65521

/** The checksum of two pieces laid end to end, from theirs and the second one's length. */
export function joinAdlers(first: number, second: number, length: number): number {
  const a1 = first & 0xffff
  const a = (a1 + (second & 0xffff) + BASE - 1) % BASE
  const b = ((first >>> 16) + (second >>> 16) + (length % BASE) * (a1 + BASE - 1)) % BASE

  return ((b << 16) | a) >>> 0
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Dec 31 · 3:42 PM EST". By hand: making a formatter takes a Worker most of its time. */
export function timeText(minute: number, zone: Sheet['zone']): string {
  const [, offset, name] = zone.findLast(([from]) => from <= minute) ?? zone[0]!
  const there = new Date((minute + offset) * 60_000)
  const hour = there.getUTCHours()
  const past = String(there.getUTCMinutes()).padStart(2, '0')

  return `${MONTHS[there.getUTCMonth()]} ${there.getUTCDate()} · ${hour % 12 || 12}:${past} ${hour < 12 ? 'AM' : 'PM'} ${name}`
}

/** The finished PNG, or null for a model that has no picture. */
export async function stamp(
  load: Load,
  sheet: Sheet,
  pixels: Uint8Array,
  { event, model, id, minute, isWeb = false }: Wanted,
): Promise<Uint8Array | null> {
  const { width, height } = sheet
  const time = minute === undefined ? '' : timeText(minute, sheet.zone)
  const start = Object.hasOwn(sheet.id.starts, model) ? sheet.id.starts[model] : undefined

  if (start === undefined) {
    return null
  }

  const base = await load(`/base/${event}/${model}.bin`)

  if (!base.ok) {
    return null
  }

  const file = inflateSync(new Uint8Array(await base.arrayBuffer()))
  const head = Array.from({ length: FILE_HEAD / 4 }, (_, i) => file.readUInt32BE(i * 4))
  let at = FILE_HEAD
  const [top, middle, bottom, timeRows, idRows] = head.slice(0, 5).map(length => file.subarray(at, (at += length))) as [
    Buffer, Buffer, Buffer, Buffer, Buffer,
  ]
  const copy = ({ left, width: wide, at }: Omit<Letter, 'step'>, x: number, rows: Uint8Array, count: number) => {
    for (let row = 0; row < count; row++) {
      // One more byte per row: the PNG's filter mark.
      rows.set(pixels.subarray(at + row * wide, at + (row + 1) * wide), row * (width + 1) + 1 + x + left)
    }
  }
  const write = (text: string, line: Line, from: number, rows: Uint8Array) => {
    for (const { letter, x } of place(text, line.letters, from)) {
      const shape = line.letters[letter]

      if (shape !== undefined) {
        copy(shape, x, rows, line.rows)
      }
    }
  }

  if (isWeb) {
    copy(sheet.web, 0, timeRows, sheet.time.rows)
  }

  write(time, sheet.time, sheet.time.end - lengthOf(time, sheet.time.letters), timeRows)
  write(id, sheet.id, start, idRows)

  // The checksum of all rows, from those of the parts, top to bottom.
  const between = sheet.id.top - sheet.time.top - sheet.time.rows
  const below = height - sheet.id.top - sheet.id.rows
  const sum = [
    [adlerOf(timeRows), sheet.time.rows],
    [head[6]!, between],
    [adlerOf(idRows), sheet.id.rows],
    [head[7]!, below],
  ].reduce((all, [next, rows]) => joinAdlers(all, next!, rows! * (width + 1)), head[5]!)
  const end = Buffer.alloc(4)
  end.writeUInt32BE(sum)

  return Buffer.concat([
    top,
    chunk('IDAT', pack(timeRows, 1)),
    middle,
    chunk('IDAT', pack(idRows, 1)),
    bottom,
    chunk('IDAT', end),
    chunk('IEND', new Uint8Array(0)),
  ])
}
