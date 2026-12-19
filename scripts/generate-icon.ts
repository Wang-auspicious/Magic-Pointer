import sharp from 'sharp';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';

const sizes = [16, 20, 24, 32, 40, 48, 64, 80, 96, 128, 256];
const artwork = path.resolve(__dirname, '../assets/app/icon.svg');

export async function generateIcon(output: string): Promise<void> {
  const png = path.join(path.dirname(output), path.parse(output).name + '.png');
  await sharp(artwork).resize(1024, 1024).png().toFile(png);
  const frames: Buffer[] = [];
  for (const size of sizes) {
    const rgba = await sharp(artwork)
      .resize(size, size)
      .ensureAlpha()
      .raw()
      .toBuffer();
    const pixels = Buffer.alloc(size * size * 4);
    const mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size);
    const header = Buffer.alloc(40);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const from = (y * size + x) * 4;
        const to = ((size - 1 - y) * size + x) * 4;
        if (rgba[from + 3] === 0) {
          const row = (size - 1 - y) * Math.ceil(size / 32) * 4;
          mask[row + (x >> 3)] |= 0x80 >> (x % 8);
        }
        pixels[to] = rgba[from + 2];
        pixels[to + 1] = rgba[from + 1];
        pixels[to + 2] = rgba[from];
        pixels[to + 3] = rgba[from + 3];
      }
    }
    header.writeUInt32LE(40);
    header.writeInt32LE(size, 4);
    header.writeInt32LE(size * 2, 8);
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(32, 14);
    header.writeUInt32LE(pixels.length + mask.length, 20);
    frames.push(Buffer.concat([header, pixels, mask]));
  }
  const directory = Buffer.alloc(6 + frames.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  for (const [index, frame] of frames.entries()) {
    const entry = 6 + index * 16;
    directory[entry] = directory[entry + 1] =
      sizes[index] === 256 ? 0 : sizes[index];
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(frame.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
  }
  await writeFile(output, Buffer.concat([directory, ...frames]));
}
if (require.main === module) {
  generateIcon(path.resolve(process.argv[2] || 'assets/app/icon.ico')).catch(
    error => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
