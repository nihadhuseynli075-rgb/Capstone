import { loadImage, MAX_SOURCE_BYTES, PhotoError } from "../features/profile/preparePhoto";

/**
 * Getting a picture for a question ready to upload: the whole picture, redrawn
 * no larger than a page shows it.
 *
 * The same two reasons as for a profile photo (see preparePhoto). A photo
 * straight from a phone is bigger than the API takes, and its file says where
 * it was taken, which everybody who takes the test could read from the
 * picture. Redrawing leaves all of that behind. The API takes the details out
 * as well (see pictureDetails), for a request that did not come from here.
 */

/** The longest side of a stored picture, in pixels: a diagram stays sharp when it is zoomed on a phone. */
const LONGEST_SIDE = 1600;

/** The largest picture the API stores (see questionImages). */
const MAX_STORED_BYTES = 2 * 1024 * 1024;

/** The size a picture is drawn at: its own, or smaller with the same shape. A small one is not blown up. */
export function drawnSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, LONGEST_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * The ways to store it, best first; the first that fits is taken. A PNG is
 * nearly always a drawing or a screenshot, whose thin lines and letters JPEG
 * smears, so it stays one unless that comes out too big, as a photo does.
 */
export function waysToStore(sourceType: string): Array<{ type: "image/png" | "image/jpeg"; quality?: number }> {
  const asPhoto = [
    { type: "image/jpeg" as const, quality: 0.88 },
    { type: "image/jpeg" as const, quality: 0.7 }
  ];
  return sourceType === "image/png" ? [{ type: "image/png" }, ...asPhoto] : asPhoto;
}

export async function prepareQuestionPicture(file: File): Promise<File> {
  // A photo with no type at all is left to whether it can be drawn, as there.
  if (file.type.length > 0 && !file.type.startsWith("image/")) throw new PhotoError("not-image");
  if (file.size > MAX_SOURCE_BYTES) throw new PhotoError("too-large");

  const address = URL.createObjectURL(file);

  try {
    // Already the right way up: the browser turns it as the camera recorded.
    const image = await loadImage(address);
    if (image.naturalWidth === 0 || image.naturalHeight === 0) throw new PhotoError("unreadable");
    const { width, height } = drawnSize(image.naturalWidth, image.naturalHeight);

    for (const way of waysToStore(file.type)) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new PhotoError("unreadable");

      if (way.type === "image/jpeg") {
        // JPEG has no transparency: see-through parts are laid on white.
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
      }
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, width, height);

      const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, way.type, way.quality));
      if (!picture) throw new PhotoError("unreadable");
      if (picture.size > MAX_STORED_BYTES) continue;

      // Named after what it is: the file's own name can say something too.
      return new File([picture], way.type === "image/png" ? "picture.png" : "picture.jpg", { type: way.type });
    }

    throw new PhotoError("too-large");
  } finally {
    URL.revokeObjectURL(address);
  }
}
