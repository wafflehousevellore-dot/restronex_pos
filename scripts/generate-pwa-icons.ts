/**
 * Builds the maskable app icons: the logo inside Android's safe zone (centre 80%) on a full-bleed tile.
 * Also the iPhone icon: iOS cuts the corners itself and paints see-through ones, so it must be opaque.
 */
import path from "node:path";
import sharp from "sharp";

const pub = path.join(__dirname, "../public");

async function main() {
  const src = path.join(pub, "icon-512.png");
  const { data } = await sharp(src).extract({ left: 40, top: 256, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const background = { r: data[0], g: data[1], b: data[2], alpha: 1 };
  for (const size of [192, 512]) {
    // The mark's corners sit 46% from the centre in the source; 0.8 brings them inside the 40% circle.
    const inner = Math.round(size * 0.8);
    const mark = await sharp(src).resize(inner, inner).toBuffer();
    await sharp({ create: { width: size, height: size, channels: 4, background } })
      .composite([{ input: mark, gravity: "centre" }])
      .flatten({ background })
      .png({ compressionLevel: 9 })
      .toFile(path.join(pub, `icon-maskable-${size}.png`));
  }
  await sharp(src).resize(180, 180).flatten({ background }).png({ compressionLevel: 9 }).toFile(path.join(pub, "apple-touch-icon.png"));
}

void main();
