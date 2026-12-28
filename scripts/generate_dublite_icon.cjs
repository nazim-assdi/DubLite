'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'assets', 'branding', 'dublite_icon.svg');
const output = path.join(root, 'assets', 'branding', 'dublite_icon.png');
const temporary = output + '.tmp.png';

async function main() {
  await fs.mkdir(path.dirname(output), { recursive: true });
  await sharp(source)
    .resize(512, 512, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png({ compressionLevel: 9, palette: false })
    .toFile(temporary);

  const metadata = await sharp(temporary).metadata();
  if (metadata.format !== 'png' || metadata.width !== 512 || metadata.height !== 512 || metadata.channels !== 4) {
    throw new Error('Generated launcher icon is not a 512x512 transparent RGBA PNG.');
  }

  await fs.rename(temporary, output);
  console.log('Generated 512x512 transparent DubLite launcher PNG.');
}

main().catch(async (error) => {
  console.error(error);
  try { await fs.unlink(temporary); } catch (_) {}
  process.exitCode = 1;
});
