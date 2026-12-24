import type {
  ExamQuestion,
  FriendPerson,
  SiteLanguage,
  StudentTest,
  StudentTestDraft,
  StudentTestSummary
} from "@grade9/shared";
import { accountToken } from "./accountToken";
import { apiRequest } from "./apiClient";
import { prepareQuestionPicture } from "./questionPicture";

/**
 * Tests students make themselves: the owner's side and the friends' side, all
 * of which need a signed-in account, as the friends list does. Sitting a test
 * and reporting a question go through testsApi instead, since a guest can do
 * both (see startStudentTest and reportQuestion).
 */

export interface MyTests {
  tests: StudentTest[];
  /** The bank questions the tests pick, as a student sees them; null when the bank no longer has one. */
  picks: Record<string, ExamQuestion | null>;
}

export async function fetchMyTests(language: SiteLanguage): Promise<MyTests> {
  return apiRequest<MyTests>(`/api/student-tests/mine?language=${language}`, { token: await accountToken() });
}

export interface CommunityTests {
  tests: StudentTestSummary[];
  /** Where the list goes on from, for the next call; null at its end. */
  next: number | null;
}

/** A page of the tests published for everyone, from the start or from the last page's `next`. */
export async function fetchCommunityTests(from = 0): Promise<CommunityTests> {
  return apiRequest<CommunityTests>(`/api/student-tests/community?from=${from}`, { token: await accountToken() });
}

export interface PersonTests {
  person: FriendPerson;
  isMe: boolean;
  tests: StudentTestSummary[];
}

export async function fetchPersonTests(accountId: string): Promise<PersonTests> {
  return apiRequest<PersonTests>(`/api/student-tests/people/${encodeURIComponent(accountId)}`, {
    token: await accountToken()
  });
}

export interface BankPage {
  questions: ExamQuestion[];
  /** How many questions match, of which only the first are sent. */
  total: number;
}

export async function fetchBankForPicking(
  subjectId: string,
  options: { language: SiteLanguage; topicId?: string; search?: string }
): Promise<BankPage> {
  const query = new URLSearchParams({ subject: subjectId, language: options.language });
  if (options.topicId) query.set("topic", options.topicId);
  if (options.search?.trim()) query.set("search", options.search.trim());
  return apiRequest<BankPage>(`/api/student-tests/bank?${query}`, { token: await accountToken() });
}

/**
 * Saves a new test, or the owner's changes to one (`id`).
 *
 * `newId` is the id a new test gets, the same on every try, so a save whose
 * answer was lost and is sent again does not make a second copy. `updatedAt`
 * is the version that was opened: the API refuses, with the code "changed",
 * when the test has been saved from somewhere else since. Left out, it is
 * saved over whatever is there.
 */
export async function saveStudentTest(
  id: string | null,
  draft: StudentTestDraft,
  { newId, updatedAt }: { newId: string; updatedAt?: string }
): Promise<StudentTest> {
  const { test } = await apiRequest<{ test: StudentTest }>(
    id ? `/api/student-tests/${encodeURIComponent(id)}` : "/api/student-tests",
    { method: id ? "PUT" : "POST", body: id ? { ...draft, updatedAt } : { ...draft, id: newId }, token: await accountToken() }
  );
  return test;
}

export async function deleteStudentTest(id: string): Promise<void> {
  await apiRequest<{ done: true }>(`/api/student-tests/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token: await accountToken()
  });
}

/**
 * Uploads a picture for one of the student's own questions, and gives back its
 * link. Redrawn first, so that nothing but the picture leaves the device.
 * Rejects with a PhotoError when it cannot be.
 */
export async function uploadTestPicture(chosen: File): Promise<string> {
  const file = await prepareQuestionPicture(chosen);
  const dataBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("The picture could not be read."));
    reader.readAsDataURL(file);
  });
  const { imageUrl } = await apiRequest<{ imageUrl: string }>("/api/student-tests/image", {
    method: "POST",
    body: { fileName: file.name, contentType: file.type, dataBase64 },
    token: await accountToken()
  });
  return imageUrl;
}
