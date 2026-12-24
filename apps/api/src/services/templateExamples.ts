/**
 * The questions of the example rows in the Bulk import templates
 * (apps/web/src/lib/importTemplate.ts). A test in apps/web checks that the two
 * lists are the same.
 */
const examplePrompts = new Set([
  "Solve for x: 3x + 5 = 20",
  "Two angles of a triangle are 40° and 25°. Find the third angle in degrees.",
  "Triangles ABC and DEF in the picture are similar. Find x.",
  "Choose the correct option: She ... to school by bus every day.",
  "When does the library club meet?",
  "Who talked about a book last week?",
  "What is the text mainly about?",
  "В каком падеже стоит слово «книгу» в предложении «Я читаю книгу»?",
  "Куда пошла Аня утром?",
  "Кто подошёл к Ане через час?",
  "Какое настроение у текста?",
  "Hansı söz isimdir?",
  "Kənan bağda nə əkdi?",
  "Kənan nə söz verdi?",
  "Mətnə əsasən Kənanın babasından nə öyrəndiyini bir-iki cümlə ilə yazın."
]);

/**
 * Whether a row still is one of the template's examples. Both the source and
 * the question have to match: a question typed over an example row keeps the
 * source "Template example", and it has to be imported.
 */
export function isTemplateExample(prompt: string, source: string): boolean {
  return source.trim().toLowerCase() === "template example" && examplePrompts.has(prompt.trim());
}
