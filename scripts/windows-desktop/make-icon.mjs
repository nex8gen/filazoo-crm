import { writeFile } from "node:fs/promises";
import sharp from "sharp";

const [source, destination] = process.argv.slice(2);
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = await Promise.all(sizes.map((size) =>
  sharp(source).resize(size, size, { fit: "contain", background: "transparent" }).png().toBuffer()
));

// ICO directory entries point to embedded PNG images at each Windows icon size.
const directory = Buffer.alloc(6 + sizes.length * 16);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;

for (const [index, image] of images.entries()) {
  const entry = 6 + index * 16;
  const dimension = sizes[index] === 256 ? 0 : sizes[index];
  directory[entry] = dimension;
  directory[entry + 1] = dimension;
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(image.length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += image.length;
}

await writeFile(destination, Buffer.concat([directory, ...images]));
