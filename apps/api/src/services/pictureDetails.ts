/**
 * Taking a picture's details out of its file: the place it was taken, the
 * camera, the time, the owner's name, a second picture hidden behind the first.
 *
 * A question's picture is in a public bucket and its address goes to everybody
 * who takes the test, and a phone writes the place into every photo. The
 * browser redraws a picture before it sends it, which leaves all of that
 * behind (see prepareQuestionPicture in the web app). This is the same promise
 * kept by the API, for a request that did not come from that page.
 *
 * Each format is read piece by piece, and only the pieces a browser needs to
 * draw the picture are copied. The list is of what is kept, not of what is
 * taken out, so a kind of note nobody has thought of yet goes too. Colour
 * profiles go as well: they name the maker of the device. The one thing kept
 * from a photo's details is which way up it is, written again on its own;
 * without it a photo from a phone would lie on its side.
 *
 * Null means the file is not put together as its format says it must be. It
 * is refused then: a file that cannot be read cannot be promised to be clean.
 */
export function withoutDetails(bytes: Buffer, contentType: string): Buffer | null {
  if (contentType === "image/jpeg") return cleanJpeg(bytes);
  if (contentType === "image/png") return cleanPng(bytes);
  if (contentType === "image/webp") return cleanWebp(bytes);
  return null;
}

// ---------------------------------------------------------------------------
// Which way up
// ---------------------------------------------------------------------------

const ORIENTATION_TAG = 0x0112;
const EXIF_HEADER = Buffer.from("Exif\0\0", "latin1");

/** The orientation (2 to 8) in a block of Exif details, or null when it is upright or not said. */
function orientationIn(details: Buffer): number | null {
  const tiff = details.subarray(0, 6).equals(EXIF_HEADER) ? details.subarray(6) : details;
  if (tiff.length < 8) return null;

  const order = tiff.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const short = (at: number) => (order === "II" ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const long = (at: number) => (order === "II" ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));

  if (short(2) !== 42) return null;
  const directory = long(4);
  if (directory + 2 > tiff.length) return null;

  const entries = short(directory);
  for (let index = 0; index < entries; index += 1) {
    const at = directory + 2 + index * 12;
    if (at + 12 > tiff.length) return null;
    if (short(at) !== ORIENTATION_TAG) continue;
    // Type 3 is a short, and there is one of it: the value sits in the entry.
    const value = short(at + 2) === 3 && long(at + 4) === 1 ? short(at + 8) : 0;
    return value >= 2 && value <= 8 ? value : null;
  }
  return null;
}

/** A block of details that says which way up the picture is, and nothing else. */
function onlyOrientation(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("MM", 0, "latin1");
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4); // where the list of entries starts
  tiff.writeUInt16BE(1, 8); // one entry
  tiff.writeUInt16BE(ORIENTATION_TAG, 10);
  tiff.writeUInt16BE(3, 12); // a short
  tiff.writeUInt32BE(1, 14); // one of it
  tiff.writeUInt16BE(orientation, 18);
  return tiff; // the last four bytes, zero: no second list
}

// ---------------------------------------------------------------------------
// JPEG
// ---------------------------------------------------------------------------

const JPEG_START = Buffer.from([0xff, 0xd8]);
const JPEG_END = Buffer.from([0xff, 0xd9]);

/** Frame headers: the size and kind of the picture. 0xc4, 0xc8 and 0xcc sit in the same range and are not. */
const isFrameHeader = (marker: number) => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

/** Tables the picture is decoded with: Huffman, arithmetic, quantisation, line count, restart interval. */
const JPEG_TABLES = new Set([0xc4, 0xcc, 0xdb, 0xdc, 0xdd]);

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function cleanJpeg(bytes: Buffer): Buffer | null {
  if (!bytes.subarray(0, 2).equals(JPEG_START)) return null;

  const kept: Buffer[] = [];
  let orientation: number | null = null;
  let detailsRead = false;
  let framed = false;
  let scanned = false;
  let at = 2;

  for (;;) {
    if (bytes[at] !== 0xff) return null;
    // Any number of 0xff may stand in front of a marker.
    while (bytes[at] === 0xff) at += 1;
    const marker = bytes[at];
    if (marker === undefined) return null;
    at += 1;

    // The end. Whatever follows it (a second picture, a short film) is not
    // part of this one and is left behind.
    if (marker === 0xd9) break;

    if (at + 2 > bytes.length) return null;
    const length = bytes.readUInt16BE(at);
    const end = at + length;
    if (length < 2 || end > bytes.length) return null;
    const payload = bytes.subarray(at + 2, end);
    at = end;

    if (marker === 0xda) {
      if (!framed) return null;
      scanned = true;
      // The picture itself has no length: it runs to the next marker. Inside
      // it 0xff is only ever followed by 0x00 or by a restart marker.
      let stop = at;
      while (stop < bytes.length) {
        if (bytes[stop] !== 0xff) stop += 1;
        else if (bytes[stop + 1] === 0x00 || (bytes[stop + 1] >= 0xd0 && bytes[stop + 1] <= 0xd7)) stop += 2;
        else break;
      }
      if (stop >= bytes.length) return null;
      kept.push(jpegSegment(marker, payload), bytes.subarray(at, stop));
      at = stop;
    } else if (isFrameHeader(marker)) {
      framed = true;
      kept.push(jpegSegment(marker, payload));
    } else if (JPEG_TABLES.has(marker)) {
      kept.push(jpegSegment(marker, payload));
    } else if (marker === 0xe1 && !detailsRead && payload.subarray(0, 6).equals(EXIF_HEADER)) {
      detailsRead = true;
      orientation = orientationIn(payload);
    } else if (marker === 0xe0 && payload.length >= 14 && payload.toString("latin1", 0, 5) === "JFIF\0") {
      // The pixel shape, without the small copy of the picture that may follow it.
      const shape = Buffer.from(payload.subarray(0, 14));
      shape[12] = 0;
      shape[13] = 0;
      kept.push(jpegSegment(marker, shape));
    } else if (marker === 0xee && payload.length >= 12 && payload.toString("latin1", 0, 5) === "Adobe") {
      // How the colours are stored. Without it some pictures come out in the wrong ones.
      kept.push(jpegSegment(marker, payload.subarray(0, 12)));
    }
    // Anything else is a note about the picture, and is left behind.
  }

  if (!scanned) return null;
  const turn = orientation === null ? [] : [jpegSegment(0xe1, Buffer.concat([EXIF_HEADER, onlyOrientation(orientation)]))];
  return Buffer.concat([JPEG_START, ...turn, ...kept, JPEG_END]);
}

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

/** The picture, its palette and see-through parts, its colours, its pixel shape, and the frames of a moving one. */
const PNG_KEPT = new Set([
  "IHDR", "PLTE", "tRNS", "gAMA", "cHRM", "sRGB", "sBIT", "bKGD", "pHYs", "acTL", "fcTL", "fdAT", "IDAT", "IEND"
]);

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(payload.length);
  const named = Buffer.concat([Buffer.from(type, "latin1"), payload]);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(named));
  return Buffer.concat([head, named, check]);
}

function cleanPng(bytes: Buffer): Buffer | null {
  const kept: Buffer[] = [bytes.subarray(0, 8)];
  let orientation: number | null = null;
  let drawn = false;
  let at = 8;

  for (;;) {
    if (at + 12 > bytes.length) return null;
    const end = at + 12 + bytes.readUInt32BE(at);
    if (end > bytes.length) return null;
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (at === 8 && type !== "IHDR") return null;

    if (type === "eXIf") orientation = orientationIn(bytes.subarray(at + 8, end - 4));
    if (type === "IDAT") drawn = true;
    if (PNG_KEPT.has(type)) kept.push(bytes.subarray(at, end));
    at = end;
    if (type === "IEND") break;
  }

  if (!drawn) return null;
  // Straight after the header (the signature and IHDR), where it may stand.
  if (orientation !== null) kept.splice(2, 0, pngChunk("eXIf", onlyOrientation(orientation)));
  return Buffer.concat(kept);
}

// ---------------------------------------------------------------------------
// WebP
// ---------------------------------------------------------------------------

/** The still picture and its see-through part. */
const WEBP_PICTURE = new Set(["VP8 ", "VP8L", "ALPH"]);

/** Bits of the header's flags that say a colour profile, details, or more details follow. */
const WEBP_PROFILE = 0x20;
const WEBP_EXIF = 0x08;
const WEBP_XMP = 0x04;

function webpChunk(type: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32LE(payload.length, 4);
  // Every piece fills an even number of bytes.
  return Buffer.concat([head, payload, Buffer.alloc(payload.length % 2)]);
}

/** The pieces from `at` to the end of `bytes`, or null when one runs past it. */
function webpPieces(bytes: Buffer, at: number): Array<{ type: string; payload: Buffer }> | null {
  const pieces: Array<{ type: string; payload: Buffer }> = [];
  while (at < bytes.length) {
    if (at + 8 > bytes.length) return null;
    const length = bytes.readUInt32LE(at + 4);
    if (at + 8 + length > bytes.length) return null;
    pieces.push({ type: bytes.toString("latin1", at, at + 4), payload: bytes.subarray(at + 8, at + 8 + length) });
    at += 8 + length + (length % 2);
  }
  return pieces;
}

function cleanWebp(bytes: Buffer): Buffer | null {
  if (bytes.length < 12) return null;
  const end = 8 + bytes.readUInt32LE(4);
  if (end < 12 || end > bytes.length) return null;

  const pieces = webpPieces(bytes.subarray(0, end), 12);
  if (!pieces) return null;

  const kept: Buffer[] = [];
  let header: Buffer | null = null;
  let orientation: number | null = null;
  let drawn = false;

  for (const { type, payload } of pieces) {
    if (type === "VP8X") {
      if (header || payload.length < 10) return null;
      header = Buffer.from(payload.subarray(0, 10));
    } else if (type === "EXIF") {
      orientation ??= orientationIn(payload);
    } else if (type === "ANIM") {
      kept.push(webpChunk(type, payload.subarray(0, 6)));
    } else if (type === "ANMF") {
      // One frame of a moving picture: where it goes, then pieces of its own.
      const inside = payload.length < 16 ? null : webpPieces(payload, 16);
      if (!inside) return null;
      const picture = inside.filter((piece) => WEBP_PICTURE.has(piece.type));
      if (picture.some((piece) => piece.type !== "ALPH")) drawn = true;
      const frame = [payload.subarray(0, 16), ...picture.map((piece) => webpChunk(piece.type, piece.payload))];
      kept.push(webpChunk(type, Buffer.concat(frame)));
    } else if (WEBP_PICTURE.has(type)) {
      if (type !== "ALPH") drawn = true;
      kept.push(webpChunk(type, payload));
    }
  }

  if (!drawn) return null;

  if (header) {
    header[0] &= ~(WEBP_PROFILE | WEBP_EXIF | WEBP_XMP);
    // Only a file with this header can say which way up it is.
    if (orientation !== null) {
      header[0] |= WEBP_EXIF;
      kept.push(webpChunk("EXIF", onlyOrientation(orientation)));
    }
    kept.unshift(webpChunk("VP8X", header));
  }

  const body = Buffer.concat([Buffer.from("WEBP", "latin1"), ...kept]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
