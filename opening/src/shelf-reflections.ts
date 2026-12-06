import * as T from 'three';
import studioUrl from './rhine-room/studio-reflections.rgba16f.gz?url';

// Captured from studioReflections in solid-shelf.ts. Each mip contains six
// RGBA16F faces in Three's imported cube orientation (+X, -X, +Y, -Y, +Z, -Z).
const mipSizes = [256, 128, 64, 32, 16, 8];
const byteLength = mipSizes.reduce((sum, size) => sum + size * size * 6 * 4 * 2, 0);
const gzipLength = 634410;
const cubeCRC32 = 0xdbdf8c1d;

let studioFile:Promise<Blob | undefined> | undefined;
async function fetchStudioFile() {
  try {
    const response = await fetch(studioUrl, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) return;
    const gzip = await response.blob();
    if (gzip.size !== gzipLength) return;
    // The gzip trailer identifies the expected cube. DecompressionStream
    // independently checks the compressed payload against that trailer.
    const trailer = new DataView(await gzip.slice(-8).arrayBuffer());
    if (trailer.getUint32(0, true) !== cubeCRC32 || trailer.getUint32(4, true) !== byteLength) return;
    return gzip;
  } catch { /* Retry a missing or interrupted asset on the next visit. */ }
}

export function preloadStudioFile() {
  return studioFile ??= fetchStudioFile().then(file=>{
    if (!file) studioFile=undefined;
    return file;
  });
}

export async function readStudioReflections(): Promise<Uint16Array | undefined> {
  try {
    const gzip=await preloadStudioFile();
    if (!gzip) return;
    const stream = gzip.stream().pipeThrough(new DecompressionStream('gzip'));
    const buffer = await new Response(stream).arrayBuffer();
    if (buffer.byteLength === byteLength) return new Uint16Array(buffer);
  } catch { /* The rack can generate its studio lighting locally. */ }
  studioFile=undefined;
}

export function studioCube(pixels: Uint16Array) {
  const faces = Array.from({ length: 6 }, () => ({
    width: mipSizes[0], height: mipSizes[0], mipmaps: [] as T.CompressedTextureMipmap[]
  }));
  let offset = 0;
  for (const size of mipSizes) {
    const length = size * size * 4;
    for (const face of faces) {
      const data = pixels.subarray(offset, offset + length);
      face.mipmaps.push({ width: size, height: size, data });
      offset += length;
    }
  }
  const texture = new T.CompressedCubeTexture(faces, undefined, T.HalfFloatType);
  texture.colorSpace = T.LinearSRGBColorSpace;
  texture.isPMREMTexture = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return { texture, dispose: () => texture.dispose() };
}
