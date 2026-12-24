import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { withoutDetails } from "./pictureDetails";

/**
 * R1223-Nihad-S01: a photo a student put in a question kept the place where it
 * was taken. The files are real ones, written by an image library, with made-up
 * details in every place such a file can hold them: Exif with a place, a camera
 * and a turn, XMP, comments and text notes.
 */

const read = (text: string) => Buffer.from(text, "base64");

const FILES = {
  jpeg: read(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/4QDERXhpZgAATU0AKgAAAAgABAEPAAIAAAAMAAAAPgEQAAIAAAAMAAAASgESAAMAAAABAAYAAIglAAQAAA" +
    "ABAAAAVgAAAABTZWNyZXRNYWtlcgBTZWNyZXRQaG9uZQAABAABAAIAAAACTgAAAAACAAUAAAADAAAAjAADAAIAAAACRQAAAAAEAAUAAAADAAAA" +
    "pAAAAAAAAAAoAAAAAQAAABYAAAABAAAADQAAAAEAAAAxAAAAAQAAADIAAAABAAAADwAAAAH/4QBaaHR0cDovL25zLmFkb2JlLmNvbS94YXAvMS" +
    "4wLwA8eDp4bXBtZXRhIHhtbG5zOng9ImFkb2JlOm5zOm1ldGEvIj5TZWNyZXRQbGFjZTwveDp4bXBtZXRhPv/+AAxTZWNyZXROb3Rl/9sAQwAN" +
    "CQoLCggNCwoLDg4NDxMgFRMSEhMnHB4XIC4pMTAuKS0sMzpKPjM2RjcsLUBXQUZMTlJTUjI+WmFaUGBKUVJP/9sAQwEODg4TERMmFRUmTzUtNU" +
    "9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09P/8AAEQgABAAGAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEB" +
    "AAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGB" +
    "kaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrC" +
    "w8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAw" +
    "QHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFla" +
    "Y2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9P" +
    "X29/j5+v/aAAwDAQACEQMRAD8AXSNEsPK/1XaiiisoydtzowVWp7CPvP7z/9k="
  ),
  jpegProgressive: read(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/4QDERXhpZgAATU0AKgAAAAgABAEPAAIAAAAMAAAAPgEQAAIAAAAMAAAASgESAAMAAAABAAEAAIglAAQAAA" +
    "ABAAAAVgAAAABTZWNyZXRNYWtlcgBTZWNyZXRQaG9uZQAABAABAAIAAAACTgAAAAACAAUAAAADAAAAjAADAAIAAAACRQAAAAAEAAUAAAADAAAA" +
    "pAAAAAAAAAAoAAAAAQAAABYAAAABAAAADQAAAAEAAAAxAAAAAQAAADIAAAABAAAADwAAAAH//gAMU2VjcmV0Tm90Zf/bAEMADQkKCwoIDQsKCw" +
    "4ODQ8TIBUTEhITJxweFyAuKTEwLiktLDM6Sj4zNkY3LC1AV0FGTE5SU1IyPlphWlBgSlFST//bAEMBDg4OExETJhUVJk81LTVPT09PT09PT09P" +
    "T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT//CABEIAAQABgMBIgACEQEDEQH/xAAUAAEAAAAAAAAAAAAAAAAAAAAA/8" +
    "QAFQEBAQAAAAAAAAAAAAAAAAAAAgP/2gAMAwEAAhADEAAAAQFP/8QAFhABAQEAAAAAAAAAAAAAAAAAAwIR/9oACAEBAAEFAiGM/8QAGREAAQUA" +
    "AAAAAAAAAAAAAAAAAgABAxIh/9oACAEDAQE/AYSKjav/xAAVEQEBAAAAAAAAAAAAAAAAAAABAP/aAAgBAgEBPwEb/8QAFRABAQAAAAAAAAAAAA" +
    "AAAAAAADH/2gAIAQEABj8Cj//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAT8hc//aAAwDAQACAAMAAAAQ+//EABYRAAMAAAAAAAAAAAAA" +
    "AAAAAAAxkf/aAAgBAwEBPxB6U//EABcRAAMBAAAAAAAAAAAAAAAAAAABETH/2gAIAQIBAT8QZNP/xAAVEAEBAAAAAAAAAAAAAAAAAAAAgf/aAA" +
    "gBAQABPxCff//Z"
  ),
  png: read(
    "iVBORw0KGgoAAAANSUhEUgAAAAYAAAAECAIAAAAiZtkUAAAAEXRFWHRBdXRob3IAU2VjcmV0TmFtZbea9UUAAAAhaVRYdFhNTDpjb20uYWRvYm" +
    "UueG1wAAAAAABTZWNyZXRQbGFjZQYSodcAAAC8ZVhJZk1NACoAAAAIAAQBDwACAAAADAAAAD4BEAACAAAADAAAAEoBEgADAAAAAQAIAACIJQAE" +
    "AAAAAQAAAFYAAAAAU2VjcmV0TWFrZXIAU2VjcmV0UGhvbmUAAAQAAQACAAAAAk4AAAAAAgAFAAAAAwAAAIwAAwACAAAAAkUAAAAABAAFAAAAAw" +
    "AAAKQAAAAAAAAAKAAAAAEAAAAWAAAAAQAAAA0AAAABAAAAMQAAAAEAAAAyAAAAAQAAAA8AAAABRm4qmAAAABpJREFUeJxjZGBg0GAQQUYsDDYi" +
    "DAwoiDghAI7sA1buemU4AAAAAElFTkSuQmCC"
  ),
  webp: read(
    "UklGRkYBAABXRUJQVlA4WAoAAAAMAAAABQAAAwAAVlA4TCAAAAAvBcAAALmM6H/sIqL/AYVsI0AHdv5iP8KgDEVMAMBKD0VYSUa8AAAATU0AKg" +
    "AAAAgABAEPAAIAAAAMAAAAPgEQAAIAAAAMAAAASgESAAMAAAABAAMAAIglAAQAAAABAAAAVgAAAABTZWNyZXRNYWtlcgBTZWNyZXRQaG9uZQAA" +
    "BAABAAIAAAACTgAAAAACAAUAAAADAAAAjAADAAIAAAACRQAAAAAEAAUAAAADAAAApAAAAAAAAAAoAAAAAQAAABYAAAABAAAADQAAAAEAAAAxAA" +
    "AAAQAAADIAAAABAAAADwAAAAFYTVAgOwAAADx4OnhtcG1ldGEgeG1sbnM6eD0iYWRvYmU6bnM6bWV0YS8iPlNlY3JldFBsYWNlPC94OnhtcG1l" +
    "dGE+AA=="
  ),
  webpFrames: read(
    "UklGRr4BAABXRUJQVlA4WAoAAAAOAAAABQAAAwAAQU5JTQYAAAAAAAAAAABBTk1GVAAAAAAAAAAAAAUAAAMAAGQAAAJWUDhMOwAAAC8FwAAAv0" +
    "CQbTOwItyf6QiDIhBIhsifa5z5L0IKALvnAIVtG6mp43tmiOh/gIQyDmqs85Klth577vsDAEFOTUYoAAAAAAAAAAAABQAAAwAAZAAAAFZQOEwP" +
    "AAAALwXAAAAHEP2P/gciov8BAEVYSUbCAAAARXhpZgAATU0AKgAAAAgABAEPAAIAAAAMAAAAPgEQAAIAAAAMAAAASgESAAMAAAABAAEAAIglAA" +
    "QAAAABAAAAVgAAAABTZWNyZXRNYWtlcgBTZWNyZXRQaG9uZQAABAABAAIAAAACTgAAAAACAAUAAAADAAAAjAADAAIAAAACRQAAAAAEAAUAAAAD" +
    "AAAApAAAAAAAAAAoAAAAAQAAABYAAAABAAAADQAAAAEAAAAxAAAAAQAAADIAAAABAAAADwAAAAFYTVAgOwAAADx4OnhtcG1ldGEgeG1sbnM6eD" +
    "0iYWRvYmU6bnM6bWV0YS8iPlNlY3JldFBsYWNlPC94OnhtcG1ldGE+AA=="
  )
};

const typeOf = (name: string) => (name.startsWith("jpeg") ? "image/jpeg" : name.startsWith("png") ? "image/png" : "image/webp");
const clean = (name: keyof typeof FILES) => {
  const picture = withoutDetails(FILES[name], typeOf(name));
  assert.ok(picture, `${name} was refused`);
  return picture;
};
const says = (bytes: Buffer, text: string) => bytes.includes(Buffer.from(text, "latin1"));

/** The one entry of the details written back: its tag and value. */
function turnIn(bytes: Buffer): number | null {
  const at = bytes.indexOf(Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1]));
  return at === -1 ? null : bytes.readUInt16BE(at + 18);
}

describe("a picture's details", () => {
  for (const name of Object.keys(FILES) as Array<keyof typeof FILES>) {
    test(`are gone from a ${name} file, and what is left is still that kind of picture`, () => {
      assert.ok(says(FILES[name], "Secret"), "the sample says nothing to take out");

      const picture = clean(name);

      assert.equal(says(picture, "Secret"), false);
      assert.equal(says(picture, "xmpmeta"), false);
      assert.ok(picture.length < FILES[name].length);
      // Clean already: doing it again changes nothing.
      assert.deepEqual(withoutDetails(picture, typeOf(name)), picture);
    });
  }

  test("keep only which way up the picture is", () => {
    assert.equal(turnIn(clean("jpeg")), 6);
    assert.equal(turnIn(clean("png")), 8);
    assert.equal(turnIn(clean("webp")), 3);
    // Upright: nothing to say, so no details at all.
    assert.equal(says(clean("jpegProgressive"), "Exif"), false);
    assert.equal(says(clean("webpFrames"), "EXIF"), false);
  });

  test("read the same with the bytes the other way round, as another camera writes them", () => {
    const tiff = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0]);
    const details = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
    const segment = Buffer.concat([Buffer.from([0xff, 0xe1, 0, details.length + 2]), details]);
    const upright = clean("jpegProgressive");

    const turned = withoutDetails(Buffer.concat([upright.subarray(0, 2), segment, upright.subarray(2)]), "image/jpeg");

    assert.ok(turned);
    assert.equal(turnIn(turned), 5);
  });

  test("leave behind whatever follows the picture, such as a phone's second picture or film", () => {
    for (const name of ["jpeg", "png", "webp"] as const) {
      const longer = Buffer.concat([FILES[name], Buffer.from("SecretFilm"), FILES[name]]);
      assert.deepEqual(withoutDetails(longer, typeOf(name)), clean(name));
    }
  });

  test("a file cut short anywhere, or with nothing in it to draw, is refused rather than stored as it is", () => {
    for (const name of ["jpeg", "png", "webp"] as const) {
      const whole = clean(name);
      for (let length = 0; length < whole.length; length += 1) {
        assert.equal(withoutDetails(whole.subarray(0, length), typeOf(name)), null, `${name} cut to ${length}`);
      }
    }
    assert.equal(withoutDetails(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), "image/jpeg"), null);
    assert.equal(withoutDetails(FILES.jpeg, "image/gif"), null);
  });

  test("a broken list of details does not stop the picture, and is left behind", () => {
    const broken = Buffer.concat([Buffer.from("Exif\0\0MM\0", "latin1"), Buffer.from([42, 0xff, 0xff, 0xff, 0xff]), Buffer.from("Secret")]);
    const segment = Buffer.concat([Buffer.from([0xff, 0xe1, 0, broken.length + 2]), broken]);
    const upright = clean("jpegProgressive");
    assert.deepEqual(withoutDetails(Buffer.concat([upright.subarray(0, 2), segment, upright.subarray(2)]), "image/jpeg"), upright);
  });
});
