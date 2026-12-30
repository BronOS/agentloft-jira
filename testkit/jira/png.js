// Pictures for the stand-in: a real PNG of coloured boxes, made here so that no picture of anybody's lies in the repository.

import { deflateSync } from 'node:zlib'

const TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
const crc = (b) => ~b.reduce((c, x) => TABLE[(c ^ x) & 255] ^ (c >>> 8), ~0) >>> 0

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc(body), body.length + 4)
  return out
}

/** In base64. @param {number} w @param {number} h @param {number[]} ground @param {[number, number, number, number, number[]][]} boxes x, y, width, height, colour */
export function png(w, h, ground, boxes = []) {
  const row = w * 3 + 1
  const px = Buffer.alloc(row * h)
  const box = (x, y, bw, bh, c) => {
    for (let j = y; j < Math.min(h, y + bh); j++) for (let i = x; i < Math.min(w, x + bw); i++) px.set(c, j * row + 1 + i * 3)
  }
  box(0, 0, w, h, ground)
  for (const b of boxes) box(...b)
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
}

const [PAPER, INK, PALE, DESK, GREEN] = [[255, 255, 255], [70, 78, 92], [205, 210, 218], [228, 233, 240], [64, 150, 105]]
const receipt = (x) => [
  [x, 24, 170, 192, PAPER], [x + 18, 42, 70, 10, INK],
  ...[70, 90, 110, 130].flatMap((y) => [[x + 18, y, 80, 6, PALE], [x + 122, y, 30, 6, PALE]]),
  [x + 18, 156, 50, 9, INK], [x + 110, 156, 42, 9, INK], [x + 18, 184, 134, 14, GREEN],
]
/** The pictures of harbor.js, by attachment. */
export const FILES = {
  501: png(420, 240, DESK, [...receipt(26), ...receipt(224)]),
  502: png(320, 200, PAPER, [[0, 0, 320, 34, INK], [20, 54, 90, 90, PALE], [130, 58, 150, 10, INK], [130, 82, 110, 7, PALE], [130, 98, 80, 7, PALE], [200, 156, 100, 26, GREEN]]),
}
