#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const ref =
  process.argv[2] ??
  "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/assets/reference/my-shift-exact.png";
const actual =
  process.argv[3] ??
  "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/my-shift-v2/preview-my-shift-latest.png";
const out =
  process.argv[4] ??
  "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/my-shift-v2/my-shift-mockup-vs-preview-side-by-side.png";

const width = 1585;
const height = 992;
const labelH = 36;
const pad = 8;

const left = await sharp(ref).resize(width, height, { fit: "fill" }).png().toBuffer();
const right = await sharp(actual).resize(width, height, { fit: "fill" }).png().toBuffer();
const canvas = await sharp({
  create: {
    width: width * 2 + pad * 3,
    height: height + labelH + pad * 2,
    channels: 4,
    background: { r: 2, g: 11, b: 27, alpha: 255 }
  }
})
  .composite([
    { input: left, top: labelH + pad, left: pad },
    { input: right, top: labelH + pad, left: width + pad * 2 }
  ])
  .png()
  .toBuffer();

await writeFile(out, canvas);
console.log(JSON.stringify({ out, ref, actual }, null, 2));