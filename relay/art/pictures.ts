// What the alert pictures look like.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { Resvg } from '@resvg/resvg-js'

import { parseModel } from '../../hooks/alert.ts'
import type { Alert } from '../../hooks/alert.ts'
import { headline, shortId } from '../src/message.ts'
import { lengthOf, place } from '../src/stamp.ts'
import type { Sheet } from '../src/stamp.ts'

/** The zone of the time in the pictures, such as "Europe/Vienna" or "UTC". */
export const TIME_ZONE = 'America/New_York'

/** The drawing's own units; a picture has `SCALE` pixels for each. */
const W = 1000
const H = 500
const SCALE = 1.6
export const WIDTH = W * SCALE
export const HEIGHT = H * SCALE
export const BACK = '#121314'
const WHITE = '#F4F5F5'
const EMERALD = '#10B981'
const ROSE = '#F43F5E'
const GREY = '#9BA1A7'
const PALE = '#C9CDD1'
const CLAUDE = '#D97757'
export const INKS = [WHITE, EMERALD, ROSE, GREY, PALE, CLAUDE]

const LEFT = 56
/** Where the time ends, in pixels. */
export const RIGHT = Math.round((W - LEFT) * SCALE)

/** A line of text the relay fills in: its look and baseline, and the pixel rows it can touch. */
type Line = { font: string; ink: string; baseline: number; top: number; rows: number }

const rowsFor = (baseline: number, above: number, below: number) => {
  const top = Math.floor((baseline - above) * SCALE)

  return { baseline, top, rows: Math.ceil((baseline + below) * SCALE) - top }
}

const HEADER = 79
const HEAD = 199
export const ID: Line = {
  font: 'font-family="JetBrains Mono" font-weight="700" font-size="48"',
  ink: EMERALD,
  ...rowsFor(HEAD, 38, 2),
}
export const TIME: Line = {
  font: 'font-family="Poppins" font-weight="500" font-size="36"',
  ink: PALE,
  // One more than the time needs: for the header's "Web", which shares these rows.
  ...rowsFor(HEADER, 30, 11),
}

/** The Claude logo, 24 units wide (simple-icons, CC0). It is Anthropic's trademark. */
const LOGO = /<path.*\/>/.exec(readFileSync(new URL('claude.svg', import.meta.url), 'utf8'))![0]

const files = ['Poppins-Medium', 'Poppins-SemiBold', 'JetBrainsMono-Bold'].map(name =>
  fileURLToPath(new URL(`fonts/${name}.ttf`, import.meta.url)),
)
const drawing = (svg: string) => new Resvg(svg, { font: { fontFiles: files, loadSystemFonts: false } })

export const render = (svg: string) => drawing(svg).render()

const frame = (inner: string, scale = 1) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W * scale}" height="${H * scale}" viewBox="0 0 ${W} ${H}">${inner}</svg>`
const onBack = (inner: string) => frame(`<rect width="${W}" height="${H}" fill="${BACK}"/>${inner}`, SCALE)

/** `x` in pixels, so that every letter starts on a whole one, as the relay places it. */
const write = (line: Line, text: string, x: number) =>
  `<text x="${x / SCALE}" y="${line.baseline}" ${line.font} fill="${line.ink}">${text}</text>`

/** One letter by itself, `x` pixels from the left. */
export const letterSvg = (line: Line, letter: string, x: number) => onBack(write(line, letter, x))

/** Where a drawing ends, in its own units. */
const right = (inner: string) => {
  const box = drawing(frame(inner)).getBBox()

  return box === undefined ? 0 : box.x + box.width
}

/** How many pixels a letter moves the next one: what it adds between two others. */
export const stepOf = (line: Line, letter: string) =>
  (right(write(line, `H${letter}H`, 0)) - right(write(line, 'HH', 0))) * SCALE

type Point = [number, number]

/** How long a curve is. */
function lengthOfCurve([a, b, c, d]: [Point, Point, Point, Point]): number {
  let last = a
  let length = 0

  for (let i = 1; i <= 2000; i++) {
    const t = i / 2000
    const at = [0, 1].map(
      k => (1 - t) ** 3 * a[k]! + 3 * (1 - t) ** 2 * t * b[k]! + 3 * (1 - t) * t * t * c[k]! + t ** 3 * d[k]!,
    ) as Point
    length += Math.hypot(at[0] - last[0], at[1] - last[1])
    last = at
  }

  return length
}

/** Dashes from `from` to the end of a line that long, ending with a whole one. */
function dashes(length: number, from: number): string {
  const [dash, gap] = [15, 10]
  const count = Math.round((length - from + gap) / (dash + gap))
  const fitted = (length - from - count * dash) / (count - 1)

  return `0 ${from} ${Array(count).fill(dash).join(` ${fitted.toFixed(3)} `)} 99`
}

const MIDDLE = 361
const UP = 297
const DOWN = 425
/** Where the dashed line stops, short of its ring. */
const REST_END = 474

function paths(model: string, event: Alert['event']): string {
  const next = `${parseModel(model)!.name.split(' ')[0]} Next`
  const isRouted = event === 'routed'
  const colour = isRouted ? EMERALD : ROSE
  const [taken, other] = isRouted ? [DOWN, UP] : [UP, DOWN]
  const [takenName, otherName] = isRouted ? [next, 'normal'] : ['normal', next]
  const long = lengthOfCurve([[175, MIDDLE], [275, MIDDLE], [275, other], [375, other]]) + (REST_END - 375)

  return `<path d="M175 ${MIDDLE} C275 ${MIDDLE} 275 ${other} 375 ${other} H${REST_END}" fill="none" stroke="${GREY}" stroke-width="4.5" stroke-dasharray="${dashes(long, 46)}"/>
  <path d="M${LEFT + 30} ${MIDDLE} H175 C275 ${MIDDLE} 275 ${taken} 375 ${taken} H492" fill="none" stroke="${colour}" stroke-width="8.5"/>
  <circle cx="492" cy="${taken}" r="12.5" fill="${colour}"/>
  <circle cx="492" cy="${other}" r="7.5" fill="${BACK}" stroke="${GREY}" stroke-width="4.5"/>
  <rect x="${LEFT + 1.5}" y="${MIDDLE - 17.5}" width="35" height="35" rx="8" fill="${WHITE}"/>
  <g font-family="Poppins" font-size="38">
    <text x="530" y="${taken + 13}" font-weight="600" fill="${colour}">${takenName}</text>
    <text x="530" y="${other + 13}" font-weight="500" fill="${GREY}">${otherName}</text>
  </g>`
}

const top = (text: string) =>
  `<text x="${LEFT}" y="${HEAD}" font-family="Poppins" font-weight="600" font-size="49" fill="${WHITE}">${text}</text>`

/** The routed headline up to the ID, and the pixel where the ID starts. */
function lead(model: string): { text: string; x: number } {
  const id = '00000000'
  const text = headline({ event: 'routed', model, id }).slice(0, -shortId(id).length).trimEnd()

  return { text, x: Math.round((right(top(text)) + 14) * SCALE) }
}

export const idStart = (model: string) => lead(model).x

let sheet: Sheet | undefined

type Filling = { id?: string; time?: string; isWeb?: boolean }

/** The whole picture. Without an ID or a time, their places are left empty. */
export function pictureSvg(event: Alert['event'], model: string, { id = '', time = '', isWeb = false }: Filling = {}): string {
  const { text, x } = event === 'routed' ? lead(model) : { text: headline({ event, model, id }), x: 0 }
  let filled = ''

  if (id !== '' || time !== '') {
    sheet ??= JSON.parse(readFileSync(new URL('../public/base/sheet.json', import.meta.url), 'utf8')) as Sheet
    const { letters } = sheet.time
    filled = [
      ...place(id, sheet.id.letters, x).map(p => write(ID, p.letter, p.x)),
      ...place(time, letters, RIGHT - lengthOf(time, letters)).map(p => write(TIME, p.letter, p.x)),
    ].join('')
  }

  return onBack(`<g transform="translate(${LEFT} ${HEADER - 35}) scale(${44 / 24})" fill="${CLAUDE}">${LOGO}</g>
  <text x="${LEFT + 58}" y="${HEADER}" font-family="Poppins" font-weight="600" font-size="40" fill="${WHITE}">Claude Code${isWeb ? ' Web' : ''}</text>
  <rect x="${LEFT}" y="115" width="${W - 2 * LEFT}" height="2" fill="#303236"/>
  ${top(text)}${filled}${paths(model, event)}`)
}
