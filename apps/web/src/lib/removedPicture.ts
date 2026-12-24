/**
 * A picture a student put in a test lies in a folder named after their account
 * (see testPictures in the API), and is deleted for everybody when they take
 * it out or delete the test. The bank's pictures lie outside any folder.
 */
const STUDENT_PICTURE = /\/storage\/v1\/object\/public\/[^/]+\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[^/]+$/i;

/** How long the storage is given to say what became of a picture. */
const ANSWER_WITHIN_MS = 8000;

export function isStudentPicture(src: string): boolean {
  return STUDENT_PICTURE.test(src.split("?")[0]);
}

/**
 * Whether a student's picture that did not load is gone because its author
 * removed it: only the storage itself saying so counts. No answer, or any
 * other one, can be a passing failure, and then it is worth trying again.
 */
export async function isRemovedByAuthor(src: string): Promise<boolean> {
  if (!isStudentPicture(src)) return false;
  try {
    const response = await fetch(src, { cache: "no-store", signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
    // Supabase answers 400 with the 404 inside; "Bucket not found" is a wrong setting, not a removed picture.
    if (response.status !== 400 && response.status !== 404) return false;
    const answer = (await response.json()) as { statusCode?: unknown; message?: unknown } | null;
    return String(answer?.statusCode) === "404" && /object not found/i.test(String(answer?.message));
  } catch {
    return false;
  }
}
