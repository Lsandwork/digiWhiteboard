import sharp from "sharp";

export const TRAINING_LMS_VIEWPORT = { width: 1648, height: 928 };

/** Masks dynamic metric values, module table rows, and video interior (§26 methodology). */
export async function maskDynamicRegions(image) {
  const input = Buffer.isBuffer(image) ? image : Buffer.from(image);
  const meta = await sharp(input).metadata();
  const w = meta.width ?? TRAINING_LMS_VIEWPORT.width;
  const h = meta.height ?? TRAINING_LMS_VIEWPORT.height;
  const overlays = [];
  overlays.push({
    input: await sharp({
      create: { width: w, height: Math.round(h * 0.08), channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
    })
      .png()
      .toBuffer(),
    top: Math.round(h * 0.19),
    left: Math.round(w * 0.14)
  });
  overlays.push({
    input: await sharp({
      create: {
        width: Math.round(w * 0.85),
        height: Math.round(h * 0.22),
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 }
      }
    })
      .png()
      .toBuffer(),
    top: Math.round(h * 0.76),
    left: Math.round(w * 0.14)
  });
  overlays.push({
    input: await sharp({
      create: {
        width: Math.round(w * 0.28),
        height: Math.round(h * 0.28),
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 }
      }
    })
      .png()
      .toBuffer(),
    top: Math.round(h * 0.39),
    left: Math.round(w * 0.58)
  });
  return sharp(input).composite(overlays).png().toBuffer();
}

export async function maskedMismatchRatio(actualBuffer, referenceBuffer, maxMismatch = 0.22) {
  const viewport = TRAINING_LMS_VIEWPORT;
  const maskedActual = await maskDynamicRegions(actualBuffer);
  const maskedRef = await maskDynamicRegions(referenceBuffer);
  const left = await sharp(maskedActual)
    .resize(viewport.width, viewport.height, { fit: "fill" })
    .raw()
    .ensureAlpha()
    .toBuffer();
  const right = await sharp(maskedRef)
    .resize(viewport.width, viewport.height, { fit: "fill" })
    .raw()
    .ensureAlpha()
    .toBuffer();
  let diff = 0;
  const pixels = viewport.width * viewport.height;
  for (let i = 0; i < left.length; i += 4) {
    const dr = Math.abs(left[i] - right[i]);
    const dg = Math.abs(left[i + 1] - right[i + 1]);
    const db = Math.abs(left[i + 2] - right[i + 2]);
    if (dr + dg + db > 60) diff += 1;
  }
  const ratio = diff / pixels;
  return { ratio, pass: ratio <= maxMismatch, maskedActual, maskedRef, maxMismatch };
}