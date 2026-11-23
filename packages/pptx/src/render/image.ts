// A picture's pixel size and resolution, read from its header, for sizing tiles the way
// PowerPoint does (a tile is the image at its own DPI, times the tile's scale).

export interface ImageSize {
  width: number; // pixels
  height: number;
  dpiX: number;
  dpiY: number;
}

const DEFAULT_DPI = 96;

export function imageSize(bytes: Uint8Array): ImageSize | undefined {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // PNG: IHDR, then a pHYs chunk if the resolution is recorded.
  if (bytes.length > 24 && dv.getUint32(0) === 0x89504e47) {
    const size: ImageSize = {
      width: dv.getUint32(16),
      height: dv.getUint32(20),
      dpiX: DEFAULT_DPI,
      dpiY: DEFAULT_DPI,
    };
    for (let off = 8; off + 12 <= bytes.length;) {
      const len = dv.getUint32(off);
      const type = String.fromCharCode(...bytes.subarray(off + 4, off + 8));
      if (type === "pHYs" && len >= 9 && bytes[off + 16] === 1) {
        size.dpiX = dv.getUint32(off + 8) * 0.0254 || DEFAULT_DPI;
        size.dpiY = dv.getUint32(off + 12) * 0.0254 || DEFAULT_DPI;
      }
      if (type === "IDAT" || type === "IEND") break;
      off += 12 + len;
    }
    return size;
  }
  // JPEG: JFIF density (APP0) and the frame header (SOFn).
  if (bytes.length > 4 && dv.getUint16(0) === 0xffd8) {
    let dpiX = DEFAULT_DPI;
    let dpiY = DEFAULT_DPI;
    for (let off = 2; off + 4 <= bytes.length;) {
      if (bytes[off] !== 0xff) return undefined;
      const marker = bytes[off + 1]!;
      const len = dv.getUint16(off + 2);
      if (
        marker === 0xe0 &&
        String.fromCharCode(...bytes.subarray(off + 4, off + 9)) === "JFIF\0"
      ) {
        const units = bytes[off + 11];
        const x = dv.getUint16(off + 12);
        const y = dv.getUint16(off + 14);
        if (units === 1 && x && y) [dpiX, dpiY] = [x, y];
        if (units === 2 && x && y) [dpiX, dpiY] = [x * 2.54, y * 2.54];
      }
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      )
        return {
          width: dv.getUint16(off + 7),
          height: dv.getUint16(off + 5),
          dpiX,
          dpiY,
        };
      off += 2 + len;
    }
    return undefined;
  }
  // GIF
  if (
    bytes.length > 10 &&
    String.fromCharCode(...bytes.subarray(0, 3)) === "GIF"
  )
    return {
      width: dv.getUint16(6, true),
      height: dv.getUint16(8, true),
      dpiX: DEFAULT_DPI,
      dpiY: DEFAULT_DPI,
    };
  // BMP
  if (bytes.length > 46 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const ppmX = dv.getInt32(38, true);
    const ppmY = dv.getInt32(42, true);
    return {
      width: Math.abs(dv.getInt32(18, true)),
      height: Math.abs(dv.getInt32(22, true)),
      dpiX: ppmX > 0 ? ppmX * 0.0254 : DEFAULT_DPI,
      dpiY: ppmY > 0 ? ppmY * 0.0254 : DEFAULT_DPI,
    };
  }
  return undefined;
}
