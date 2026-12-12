import sharp from "sharp";

export const MY_SHIFT_VIEWPORT = { width: 1585, height: 992 };

const MASK_BG = { r: 4, g: 20, b: 39, alpha: 255 };

async function paint(w, h) {
  return sharp({ create: { width: w, height: h, channels: 4, background: MASK_BG } })
    .png()
    .toBuffer();
}

/** Mask dynamic KPI values, live lists, alerts, activity, and shift-log inputs. */
export async function maskMyShiftStableRegions(image, width, height) {
  const overlays = [];
  const add = async (wRatio, hRatio, topRatio, leftRatio) => {
    overlays.push({
      input: await paint(Math.round(width * wRatio), Math.round(height * hRatio)),
      top: Math.round(height * topRatio),
      left: Math.round(width * leftRatio)
    });
  };

  await add(0.82, 0.09, 0.14, 0.16);
  await add(0.96, 0.04, 0.08, 0.02);
  await add(0.96, 0.17, 0.22, 0.02);
  await add(0.72, 0.28, 0.4, 0.16);
  await add(0.96, 0.14, 0.58, 0.02);
  await add(0.32, 0.14, 0.58, 0.02);
  await add(0.32, 0.14, 0.58, 0.34);
  await add(0.32, 0.14, 0.58, 0.66);
  await add(0.96, 0.22, 0.72, 0.02);
  await add(0.7, 0.12, 0.58, 0.66);
  await add(0.96, 0.28, 0.68, 0.02);

  return sharp(image).composite(overlays).png().toBuffer();
}

export async function diffMismatchRatio(a, b, viewport = MY_SHIFT_VIEWPORT) {
  const left = await sharp(a).resize(viewport.width, viewport.height, { fit: "fill" }).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  const right = await sharp(b).resize(left.info.width, left.info.height, { fit: "fill" }).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  let diff = 0;
  const pixels = left.info.width * left.info.height;
  for (let i = 0; i < left.data.length; i += 4) {
    const dr = Math.abs(left.data[i] - right.data[i]);
    const dg = Math.abs(left.data[i + 1] - right.data[i + 1]);
    const db = Math.abs(left.data[i + 2] - right.data[i + 2]);
    if (dr + dg + db > 60) diff += 1;
  }
  return diff / pixels;
}