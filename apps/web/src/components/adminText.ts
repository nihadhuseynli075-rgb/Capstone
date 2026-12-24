/**
 * The admin dashboard's words, in English only.
 *
 * The dashboard is an internal tool and every heading, tab, label and button
 * on it is English. A few of its strings (the drop zone, the import hints and
 * the translations section) went through the site's dictionaries, so with the
 * site set to Russian or Azerbaijani one screen mixed two languages: "Переводы"
 * and "Проверьте текст ниже и нажмите Import questions." beside English
 * headings. They live here instead, so the page reads in one language
 * whatever the site language is.
 */
export const adminText = {
  translationsTitle: "Translations",
  translationsOptional: "optional",
  translationsIntro:
    "Maths questions are shown in the language a student has chosen for the site. Above is the question as first written. Add other languages here; where there is no translation, students see the text above.",
  translationPrompt: "Question text",
  translationOptions: "Options, in the same order as above",
  translationOptionFor: "translation of",
  translationCorrectOption: "Correct answer",
  translationExplanation: "Explanation",
  translationAnswer: "Correct answer in this language",
  translationAnswerHint:
    "Only for short answers that read differently, like 26 cm and 26 см. Leave empty to use the answer above.",
  translationAddOptionsFirst:
    "Fill in the options above first: each translated option is matched to one of them by its position.",
  translationErrorNoPrompt: "add the question text, or clear everything for this language.",
  // Asked when the correct answer was changed and a translated one was not.
  translationOldAnswer:
    "You changed the correct answer, but these languages still have their own old one: {answers}. Students are marked by it in that language. Save it like this?",
  translationOldAnswerStop: "Not saved yet. Change or clear the translated correct answer under Translations: {answers}.",
  translationErrorOptions: "translate every option shown, or none of them.",
  translationsListLabel: "Translations",
  translationsListNone: "none yet",

  importDropTitle: "Drop a CSV or TSV file here",
  importDropOr: "or",
  importChoose: "choose a file",
  importDropActive: "Drop to load this file",
  importLoaded: "Loaded",
  importLoadedHint: "Check it below, then press Import questions.",
  importNotSheet: "That is not a .csv or .tsv file. In Google Sheets choose File, Download, Comma-separated values.",
  importEmpty: "That file is empty.",
  importDuplicatesOne: "Row {rows} is already in the bank, so it was left out.",
  importDuplicatesMany: "Rows {rows} are already in the bank, so they were left out.",
  importChangesIntro:
    "Nothing is saved yet. This sheet would change questions or reading texts that are already in the bank: {count}. New questions it would add: {added}. Cells left blank change nothing. Check the list, then choose.",
  importChangesSave: "Save these changes and import",
  importChangesCancel: "Do not import",
  importChangesNotes: "To check before you save:",
  importChangedSince: "The question bank changed after this list was made, so nothing was saved. This is the new list.",
  importExampleRows: "Rows left out because they are still the template's examples: {rows}.",
  importNotes: "Remarks on what was read: {count}. Show them",
  importFixAndRetry:
    "Your paste is still in the box. Fix the rows below and press Import questions again: rows already in the bank are left out, so nothing goes in twice.",
  importTooBig: "That file is over 2 MB, which is far more than a question sheet. Check it is the right one.",
  importUnreadable: "That file could not be read.",
  importNotUtf8:
    "That file is not saved as UTF-8, so its Azerbaijani and Russian letters would come through as \"�\". In Excel choose File, Save As, CSV UTF-8 (Comma delimited), then choose the new file. A sheet downloaded from Google Sheets is UTF-8 already.",
  importFirstOnly: "Only one file is loaded at a time, so only the first was used.",
  importTranslationHint:
    "A translation goes in a column with the same name ending in _ru, _en or _az: question_ru, option_a_az, explanation_ru. See docs/question-format.md.",

  sessionEnded: "Your admin session has ended, so you need to sign in again.",
  sessionEndedDraft:
    "Your admin session ended before the question was saved. It has been kept: sign in again and it is saved straight away.",
  sessionEndedPicture:
    "Your admin session ended before the picture could be uploaded. The picture and the question have been kept: sign in again and the picture is uploaded straight away.",
  // A 401 dropped a press that is not made again by itself (an import, a delete).
  notDone: "Your admin session had ended, so that was not done. Press it again.",
  // Asked before something would throw away a question form with changes in it.
  discardNewForEdit:
    "The question you are typing under Add question has not been saved. Discard it and edit this question instead?",
  discardEditForAnother:
    "Your changes to the question you are editing have not been saved. Discard them and edit this question instead?",
  discardEdit: "Discard your changes to this question?",
  discardOnSignOut: "The question form has changes that have not been saved. Sign out and discard them?",
  discardPassage: "The reading text you are typing has not been saved. Discard it?",
  discardPassageOnSignOut: "The reading text you are typing has not been saved. Sign out and discard it?",
  leaveUnsaved: "What you typed here has not been saved. Leave without saving?",
  deleteLosesEdit: "Your unsaved changes to it will be lost too.",
  // Saving an edit to a question deleted elsewhere (another tab, another admin) since it was opened.
  editDeleted:
    "This question was deleted after you opened it, perhaps in another tab, so your changes cannot be saved to it. Everything in the form is still here.",
  saveAsNew: "Save as a new question",
  // Saving an edit to something saved by somebody else since it was opened.
  editChanged:
    "This was changed after you opened it, perhaps in another tab, so your changes were not saved. Opening the newest version drops what you typed here.",
  openNewest: "Open the newest version",
  discardForNewest: "This question was changed after you opened it. Open the newest version and discard your changes?",
  passagesLoading: "Loading the reading texts...",
  passagesFailed: "The reading texts could not be loaded.",
  tryAgain: "Try again",
  aiUnconfirmed:
    "Solving it again without the answer did not come to the same result. Check this one with extra care.",
  reportQuestionGone: "That question is no longer in the bank.",
  beingEdited: "Open in the Edit question tab",
  needsNoPicture: "This question needs no picture. It goes into tests when you save it.",
  // The whole bank, whatever the list is filtered to, in a form that needs no plural.
  bankCount: "Questions in the bank: {total}.",
  bankMatching: "Questions in the bank: {total}. Matching this filter: {count}.",
  noMatch: "No question matches this filter. Clear the search or choose all subjects to see the whole bank."
} as const;

/** A translation language's name, in English like the rest of the dashboard. */
export const adminLanguageNames: Record<"en" | "ru" | "az", string> = {
  en: "English",
  ru: "Russian",
  az: "Azerbaijani"
};
