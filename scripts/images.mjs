// Turns the finished photos in photos-raw/final/ into responsive AVIF + JPEG files in assets/images/.
// Run: npm run images            (skips outputs that already exist)
//      npm run images -- --force (regenerates everything)

import { access, mkdir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.join(import.meta.dirname, "..");
const INPUT_DIR = path.join(ROOT, "photos-raw", "final");
const OUTPUT_DIR = path.join(ROOT, "assets", "images");

const WIDTHS = [480, 800, 1200, 1600, 2000];
const FORMATS = [
  { ext: "avif", format: "avif", options: { quality: 50 } },
  { ext: "jpg", format: "jpeg", options: { quality: 75, mozjpeg: true } },
];

const force = process.argv.includes("--force");

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

// Widths from WIDTHS that fit into the source, never upscaled. If the source is narrower than the
// largest width, its own width is added so the sharpest version isn't lost.
function widthsFor(sourceWidth) {
  const widths = WIDTHS.filter((width) => width <= sourceWidth);
  if (sourceWidth < WIDTHS.at(-1) && !widths.includes(sourceWidth)) {
    widths.push(sourceWidth);
  }
  return widths;
}

// Writes one output file, or reads its size if it already exists (and --force isn't set).
async function writeOutput(input, outFile, width, { format, options }) {
  const output = path.join(OUTPUT_DIR, outFile);

  if (!force && (await exists(output))) {
    const { width, height } = await sharp(output).metadata();
    const { size } = await stat(output);
    return { outFile, width, height, size, skipped: true };
  }

  // Without withMetadata()/keepIccProfile(), sharp strips all metadata (GPS included)
  // and converts to sRGB.
  const info = await sharp(input, { autoOrient: true })
    .resize({ width })
    .toFormat(format, options)
    .toFile(output);
  return { outFile, ...info, skipped: false };
}

async function processPhoto(file) {
  const input = path.join(INPUT_DIR, file);
  const name = path.parse(file).name;
  const { autoOrient: source } = await sharp(input).metadata();

  // All outputs of one photo run in parallel: on glibc Linux sharp uses only one thread per
  // image (see sharp.concurrency() docs), so this is what keeps the other cores busy.
  const jobs = widthsFor(source.width).flatMap((width) =>
    FORMATS.map((fmt) =>
      writeOutput(input, `${name}-${width}.${fmt.ext}`, width, fmt),
    ),
  );
  const results = await Promise.all(jobs);

  console.log(`\n${file} (${source.width}×${source.height})`);
  for (const { outFile, width, height, size, skipped } of results) {
    const kb = Math.round(size / 1024);
    const note = skipped ? "  (exists, skipped)" : "";
    console.log(`  ${outFile.padEnd(30)} ${width}×${height}  ${kb} KB${note}`);
  }
}

const files = (await readdir(INPUT_DIR))
  .filter((file) => /\.jpe?g$/i.test(file))
  .sort();

if (files.length === 0) {
  console.log(`No .jpg files in ${path.relative(ROOT, INPUT_DIR)}/`);
} else {
  await mkdir(OUTPUT_DIR, { recursive: true });
  for (const file of files) {
    await processPhoto(file);
  }
}
