import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { safeLocalStorage } from "./safeStorage";

/**
 * Site language.
 *
 * Three languages because that is what the students actually use: English,
 * Russian and Azerbaijani. Translations are plain objects rather than a library
 * - the app has one screen's worth of chrome to translate, and a full i18n
 * runtime would be more machinery than the whole feature is worth.
 *
 * `en` is the source of truth: its keys define the shape, and the other two are
 * typed against it, so adding an English string without a translation is a
 * compile error rather than a blank label in production.
 */

const STORAGE_KEY = "examPeak.language";

export const languages = [
  { id: "en", label: "English" },
  { id: "ru", label: "Русский" },
  { id: "az", label: "Azərbaycanca" }
] as const;

export type Language = (typeof languages)[number]["id"];

const en = {
  "nav.home": "Home",
  "nav.dashboard": "Dashboard",
  "nav.newTest": "New test",
  "nav.history": "History",
  "nav.profileSettings": "Profile and settings",
  "nav.profile": "Profile",
  "nav.signIn": "Sign in",
  "nav.signOut": "Sign out",
  "nav.admin": "Admin dashboard",
  "nav.menu": "Menu",
  "footer.tagline": "Exampeak - Grade 9 mock test practice",

  "main.greeting": "Welcome back",
  // For an account made in the last day, which has nothing to come back to.
  "main.greetingNew": "Welcome",
  "main.greetingGuest": "Welcome to Exampeak",
  "main.eyebrow": "Grade 9 final exam prep",
  "main.startPractice": "Start a practice test",
  "main.noAccountNeeded": "No account needed",
  "main.subjectsTitle": "Jump straight into a subject",
  "main.lede":
    "Build a mock test from past-paper questions, sit it start to finish, and see your score and every mistake, with the right answer, at the end.",
  "main.createTest": "Create a mock test",
  "main.createTestBody":
    "Pick a subject and topics, choose a difficulty or set your own length and timer.",
  "main.history": "Test history",
  "main.historyBody": "Every test you have taken, your best result so far, and what you got wrong.",
  "main.friends": "Friends",
  "main.friendsBody": "Add friends by email or username and compare your results.",
  "main.soon": "Coming soon",
  "main.guestBanner":
    "You are taking tests as a guest. Create an account to keep your history on any device.",
  "main.testsTaken": "Tests taken",
  "main.bestScore": "Best score",
  "main.noTests": "No tests yet",
  "main.climb": "Your climb",
  "main.lastTest": "Last test",
  "main.practiseNext": "Practise next",
  "main.seeHistory": "See every test",

  // The same words the builder, the results and the history use (subjects in
  // packages/shared), so a subject has one name wherever it is read.
  "subject.math": "Mathematics",
  "subject.english": "English",
  "subject.russian": "Russian",
  "subject.azerbaijani": "Azerbaijani",
  // A full mock's own ids (see fullMockId in the shared package).
  "subject.mock-az": "Full mock (Azerbaijani sector)",
  "subject.mock-ru": "Full mock (Russian sector)",
  "subject.sectorOnly.ru": "Russian sector only",
  "subject.sectorOnly.az": "Azerbaijani sector only",

  // Header and dashboard
  // The theme button's label says what a tap does, so it names the other theme.
  "nav.themeToDark": "Switch to dark mode",
  "nav.themeToLight": "Switch to light mode",
  "main.profileBody": "Your name, photo and sign-in, plus the site language and theme.",

  // The names every other screen gives these two actions. Daily quizzes are
  // left out of the intro until they exist: their card already says "Coming
  // soon". "Practise" is the verb and "practice" the noun, as elsewhere.
  "landing.logIn": "Sign in",
  "landing.signUp": "Create account",
  "landing.label": "GRADE 9 EXAM PREPARATION",
  "landing.titleLead": "Reach your",
  "landing.titlePeak": "peak.",
  "landing.intro":
    "Exampeak helps Grade 9 students prepare for final exams through mock tests and detailed results.",
  "landing.introMore":
    "Practise by subject and difficulty, identify weak topics and track your progress as you improve.",
  "landing.mockTests": "Mock Tests",
  "landing.mockTestsBody":
    "Create practice tests based on subject, topic and difficulty using Grade 9 exam-style questions.",
  "landing.dailyQuizzes": "Daily Quizzes",
  "landing.dailyQuizzesBody":
    "Complete new daily challenges designed to become progressively more difficult.",
  "landing.trackProgress": "Track Progress",
  "landing.stepBuild": "Build a test from past-paper questions",
  "landing.stepSit": "Sit it start to finish",
  "landing.stepSitBody":
    "Answer every question in one sitting, as in the real exam. Your score and the right answers appear only at the end.",
  "landing.stepReview": "See every mistake, with the right answer",
  "landing.trackProgressBody":
    "Review your scores, test history and mistakes to understand where you can improve.",
  "landing.closing":
    "One place to practise, measure your progress and prepare with confidence for your Grade 9 final exams.",

  "settings.account": "Account",
  "settings.appearance": "Appearance",
  "settings.theme": "Theme",
  "settings.themeLight": "Light",
  "settings.themeDark": "Dark",
  "settings.language": "Language",
  "settings.languageHint": "Changes the site straight away.",
  "settings.deviceHint": "Kept on this device, so it works without an account too.",
  "settings.signedOut": "Sign in to change your name, photo or password.",
  "settings.notConfigured":
    "Accounts are not switched on yet because Supabase is not connected.",

  "profile.title": "Profile and settings",
  "profile.subtitle": "Your account, and how the site looks on this device.",
  "profile.loading": "Loading your profile...",
  "profile.unavailable":
    "Changes to your name, photo and account cannot be saved right now, because the server is not connected to the database yet.",
  "profile.retry": "Try again",
  "profile.memberSince": "Member since",
  "profile.cancel": "Cancel",

  "profile.photo": "Profile photo",
  "profile.photoHint": "Any photo works. It is cropped to a square and made smaller before it is uploaded.",
  "profile.uploadPhoto": "Upload a photo",
  "profile.changePhoto": "Change photo",
  "profile.removePhoto": "Remove photo",
  "profile.savePhoto": "Save photo",
  "profile.preparing": "Getting it ready...",
  "profile.removing": "Removing...",
  "profile.previewHint": "This is how your new photo will look. Save it to use it.",
  "profile.photoSaved": "Photo updated.",
  "profile.photoRemoved": "Photo removed.",
  "profile.photoNotImage": "That file is not a picture. Choose a photo instead.",
  "profile.photoTooLarge": "That file is too big. Choose a photo under 15 MB.",
  "profile.photoUnreadable": "That picture could not be opened. Try a JPG or PNG.",

  "profile.details": "Your details",
  "profile.name": "Name",
  "profile.email": "Email",
  "profile.emailHint": "We email a link to the new address. Your email only changes once you open it.",
  "profile.nameSaved": "Name updated.",

  "profile.signInMethods": "Ways to sign in",
  "profile.methodsHint": "However you sign in, it is the same account with the same history.",
  "profile.methodEmail": "Email and password",
  "profile.methodEmailOff": "Set a password below to sign in with your email address as well.",
  "profile.methodGoogleOff": "Connect Google to sign in with one tap.",
  "profile.connected": "Connected",
  "profile.connectGoogle": "Connect Google",
  "profile.disconnectGoogle": "Disconnect",
  "profile.openingGoogle": "Opening Google...",
  "profile.disconnectConfirm":
    "Disconnect Google? After this you will need your email and password to sign in.",
  "profile.googleConnected": "Google is connected. Next time you can sign in with it.",
  "profile.googleDisconnected": "Google is disconnected.",

  "profile.password": "Password",
  "profile.passwordHint": "At least 8 characters, with a letter and a number.",
  "profile.passwordGoogleOnly":
    "You sign in with Google. Setting a password lets you sign in with your email address as well.",
  "profile.newPassword": "New password",
  "profile.confirmPassword": "Confirm new password",
  "profile.savePassword": "Save password",
  "profile.passwordSaved": "Password updated.",
  "profile.passwordMismatch": "Those two passwords do not match.",

  "profile.deleteTitle": "Delete account",
  "profile.deleteBody":
    "This permanently deletes your profile, your photo, your friends list, every test you have taken and the tests you made. Nobody can take those any more; people who already took one keep their result. It cannot be undone.",
  "profile.deleteStart": "Delete my account",
  "profile.deleteConfirmLabel": "To confirm, type your email address",
  "profile.deleteConfirm": "Delete my account for good",
  "profile.deleting": "Deleting...",
  "profile.deleteMismatch": "That does not match your email address.",
  "profile.deletedTitle": "Your account has been deleted",
  "profile.deletedBody":
    "Your profile, your photo and your test history are gone. You can still take tests as a guest whenever you like.",
  "profile.backHome": "Back to the home page",

  // Friends
  "friends.title": "Friends",
  "friends.subtitle": "Add friends by email or username, and see how your test results compare.",
  "friends.signedOut": "Sign in to add friends and compare your progress.",
  "friends.unavailable":
    "Friends need real accounts, and the server is not connected to the database yet.",
  "friends.loading": "Loading your friends...",
  "friends.retry": "Try again",

  "friends.addTitle": "Add a friend",
  "friends.addLabel": "Email or username",
  "friends.addPlaceholder": "Their email or @username",
  "friends.addHint":
    "They need an Exampeak account already. They will see your request and can accept or decline it.",
  "friends.send": "Send request",
  "friends.sending": "Sending...",
  "friends.sent": "Request sent to {name}. You will be friends once they accept.",
  "friends.nowFriends": "You and {name} are now friends. They had already sent you a request.",

  "friends.error.invalidLookup": "Enter an email address or a username, without spaces.",
  "friends.error.yourself": "That is your own account. Add a friend instead.",
  "friends.error.noAccount": "No Exampeak account with that email or username.",
  "friends.error.alreadyFriends": "You are already friends.",
  "friends.error.alreadyRequested": "You have already sent them a request. They have not answered yet.",
  "friends.error.blocked": "A request cannot be sent to that account.",
  "friends.error.gone": "That request is no longer there. The list has been refreshed.",
  // Too many lookups by email or username within the hour (friendLookups in the API).
  "friends.error.tooManyLookups": "You have looked up a lot of people in a short time. Wait a while and try again.",
  // Removing a friendship that has already ended: it was never a request.
  "friends.error.friendGone": "That friendship has already ended. The list has been refreshed.",

  "friends.incomingTitle": "Requests for you",
  "friends.outgoingTitle": "Waiting for an answer",
  "friends.accept": "Accept",
  "friends.decline": "Decline",
  "friends.cancel": "Cancel request",
  // What a screen reader calls each button: the visible word, then whose it
  // is, so a list of a dozen "Remove" buttons can be told apart.
  "friends.acceptAria": "Accept request from {name}",
  "friends.declineAria": "Decline request from {name}",
  "friends.cancelAria": "Cancel request to {name}",
  "friends.removeAria": "Remove {name}",

  "friends.listTitle": "Your friends",
  "friends.empty": "No friends yet. Add someone above with their email or username.",
  "friends.since": "Friends since",
  "friends.remove": "Remove",
  "friends.removeConfirm": "Remove {name} from your friends? You will stop seeing each other's progress.",
  "friends.removeYes": "Yes, remove",
  "friends.removeNo": "Keep",

  "friends.compareCaption": "Your progress compared with {name}",
  "friends.you": "You",
  "friends.testsTaken": "Tests taken",
  "friends.bestScore": "Best score",
  "friends.average": "Average",
  "friends.lastActive": "Last test",
  "friends.notCounted": "Tests with a question that a student wrote do not count in these numbers.",

  // Profile and username
  "profile.nameEmpty": "Enter your name.",
  "profile.nameTooShort": "That name is too short.",
  "profile.nameTooLong": "That name is too long.",
  "profile.nameReserved": "That name could be taken for someone who runs Exampeak. Choose another.",

  "profile.emailTitle": "Email address",
  "profile.newEmail": "New email address",
  "profile.changeEmail": "Change email",
  "profile.sendingEmail": "Sending...",
  "profile.emailEmpty": "Enter your email address.",
  "profile.emailInvalid": "That does not look like an email address.",
  "profile.emailSame": "That is already your email address.",
  "profile.emailPending":
    "We sent a confirmation link to {email}. Open that email and press the link. Your address only changes after you do, so until then keep signing in with {current}.",
  "profile.emailPendingNote":
    "You may also get a link at your current address as a safety check. Open that one too.",
  "profile.emailPendingFix": "Typed it wrong? Enter the right address below and send it again.",
  "profile.emailResend": "Send the link again",
  "profile.emailResent": "We sent the link again to {email}.",
  "profile.emailChanged": "Your email address is now {email}.",
  "profile.emailGoogleOnly":
    "Your email address comes from your Google account. Set a password below first, and then you can change it here.",

  "profile.passwordEmpty": "Enter a password.",
  "profile.passwordTooShort": "Use at least 8 characters.",
  "profile.passwordNeedsMix": "Include at least one letter and one number.",
  "profile.showPassword": "Show",
  "profile.hidePassword": "Hide",
  "profile.showPasswordAria": "Show password",
  "profile.hidePasswordAria": "Hide password",

  "profile.errEmailTaken": "Another account already uses that email address.",
  "profile.errEmailInvalid": "That does not look like a valid email address.",
  "profile.errEmailNotAllowed": "We cannot send email to that address yet. Try another one.",
  "profile.errSamePassword": "That is already your password. Pick a different one.",
  "profile.errWeakPassword": "That password is too weak. Use at least 8 characters, with a letter and a number.",
  "profile.errReauth": "For your safety, sign out and sign in again, then try once more.",
  "profile.errRateLimit": "Too many attempts. Wait a minute and try again.",
  "profile.errSignInAgain": "Your sign-in has ended. Sign in again to continue.",
  "profile.errNetwork": "Could not reach the server. Check your internet connection and try again.",
  "profile.errGoogleTaken": "That Google account is already connected to a different Exampeak account.",
  "profile.errLinkingOff": "Connecting Google to an account that already exists is not switched on yet.",
  "profile.errOnlyWay": "Google is the only way into this account, so it cannot be disconnected.",
  "profile.errGoogleOff": "Signing in with Google is not switched on yet.",
  "profile.errLinkCancelled": "Connecting Google was cancelled, so nothing has changed.",
  "profile.errLinkExpired": "That link has expired or has already been used.",
  "profile.errNotConfigured": "Accounts are not switched on yet because Supabase is not connected.",
  "profile.errPhotoSize": "That photo is too big. It must be 2 MB or smaller.",
  "profile.errPhotoType": "Only JPG, PNG or WebP photos can be used.",
  "profile.errPhotoEmpty": "That photo was empty.",
  "profile.errPhotoMissing": "Choose a photo to upload.",
  "profile.errGeneric": "Something went wrong. Try again in a moment.",

  "profile.username": "Username",
  "profile.usernameRules":
    "3 to 20 characters: letters a-z, numbers, _ and a dot. It must start with a letter. Friends find you by this name.",
  "profile.usernameEmpty": "Enter a username.",
  "profile.usernameTooShort": "Use at least 3 characters.",
  "profile.usernameTooLong": "Use at most 20 characters.",
  "profile.usernameBadChars": "Only the letters a-z, numbers, _ and a dot are allowed.",
  "profile.usernameBadStart": "It must start with a letter.",
  "profile.usernameReserved": "That username is reserved. Choose another.",
  "profile.usernameTaken": "That username is taken.",
  "profile.usernameInvalid": "That username cannot be used. Use 3 to 20 letters, numbers, _ or a dot.",
  "profile.usernameAvailable": "@{username} is available.",
  "profile.usernameChecking": "Checking...",
  "profile.usernameYours": "That is your current username.",
  "profile.usernameCheckFailed": "Could not check whether it is free. You can still save it.",
  // Under the box once the sign-in has ended: nothing can be checked, or saved, until the student signs in again.
  "profile.usernameCheckSignIn": "Sign in again to check whether it is free.",
  "profile.usernameSaved": "Username updated.",
  "profile.detailsSaved": "Details updated.",
  "profile.saveDetails": "Save changes",

  // Sign-in and sign-up
  "app.loading": "Loading Exampeak...",
  "auth.unchecked":
    "Your sign-in could not be checked. You are not signed out, and a test in progress is kept. Try again in a moment.",
  "auth.loginTitle": "Welcome back",
  "auth.loginSubtitle": "Sign in to pick up your history and your best result.",
  "auth.newHere": "New here?",
  "auth.createAccountLink": "Create an account",
  "auth.guestTest": "Take a test as a guest",
  "auth.orEmailSignIn": "or sign in with your email",
  "auth.passwordPlaceholder": "Your password",
  "auth.enterPassword": "Enter your password.",
  "auth.signingIn": "Signing in...",
  "auth.checkEmailTitle": "Check your email",
  "auth.checkEmailBody":
    "If {email} is new here, we sent a confirmation link to it. Open it to finish setting up your account.",
  "auth.checkEmailNote":
    "The link expires after 24 hours, so if it has been longer than that, sign up again with the same email.",
  "auth.checkEmailHaveAccount":
    "If you already have an account with this address, no link is coming. Sign in, or set a new password.",
  "auth.setNewPassword": "Set a new password",
  "auth.emailConfirmed": "Your email address is confirmed. Sign in here.",
  "auth.otherLinkNext": "This link is done. Now open the one in the other email.",
  "auth.registerTitle": "Create your account",
  "auth.registerSubtitle": "Your tests, your history and your best result, saved and on any device.",
  "auth.haveAccount": "Already have an account?",
  "auth.signInToSeeTests": "Already have an account? Sign in to see your tests.",
  "auth.orEmailSignUp": "or sign up with your email",
  "auth.namePlaceholder": "Your name",
  "auth.newPasswordPlaceholder": "At least 8 characters",
  "auth.creatingAccount": "Creating account...",
  "auth.createAccount": "Create account",
  "auth.strengthWeak": "Weak",
  "auth.strengthFair": "Fair",
  "auth.strengthStrong": "Strong",
  "auth.continueGoogle": "Continue with Google",
  "auth.asideTitle": "Practise the real exam, then find out exactly what to fix.",
  "auth.asidePoint1": "Mock tests built from real past-paper questions",
  "auth.asidePoint2": "Marked instantly, with the right answer to every mistake",
  "auth.asidePoint3": "Your history and best result, saved to your account",
  "auth.errWrongPassword": "That email and password do not match. Check them and try again.",
  "auth.errNotConfirmed": "Confirm your email address first. Check your inbox for the link we sent.",
  "auth.errAccountExists": "There is already an account with that email. Try signing in instead.",
  "auth.errUnavailable": "Could not reach the server. Try again in a moment.",
  "auth.errSetupFailed": "Your account could not be set up just now. Try again in a moment.",
  "auth.errGoogleCancelled": "Signing in with Google was cancelled. Try again, or use your email and password.",
  "auth.errSignInLinkExpired":
    "That link has expired or has already been used. Sign in, or sign up again to be sent a new one.",
  "auth.errNotFinished": "Signing in did not finish. Try again.",

  // The year of birth: on the sign-up form, and the step a new account takes
  // before anything else when it has not given one (a first Google sign-in).
  // {year} is the latest year that can have an account (in age.check*, the
  // year typed, with {latest} the latest), {age} the youngest age
  // (MIN_ACCOUNT_AGE in packages/shared).
  "auth.birthYear": "Year of birth",
  "auth.birthYearHint": "Accounts are for students born in {year} or earlier. We keep the year only.",
  "auth.errBirthYear": "Enter the year you were born, as four digits.",
  // Asked about every year alike on the sign-up form, so it does not show the limit.
  "auth.checkYear": "You were born in {year}. Is that right?",
  "auth.checkYearYes": "Yes",
  "auth.checkYearNo": "No, change it",
  // After signing in, when tests were handed in here without an account.
  "claim.question":
    "{n} test was taken here without an account. Is it yours?|{n} tests were taken here without an account. Are they yours?",
  "claim.yes": "Yes, add it|Yes, add them",
  "claim.no": "No",
  "age.title": "What year were you born?",
  "age.subtitle": "Exampeak accounts are for students aged {age} and over. We keep the year only, never your birthday.",
  "age.notice":
    "If you were born after {year}, we show you the year to check, and then delete this new account. Tests you took before signing in are kept.",
  "age.continue": "Continue",
  "age.saving": "Checking...",
  "age.errFailed": "Your year of birth could not be saved just now. Try again in a moment.",
  "age.checkTitle": "Is {year} right?",
  "age.checkBody":
    "Exampeak accounts are for students born in {latest} or earlier. If {year} is right, this new account will be deleted, and you can keep practising without one. Tests you took before signing in stay as they are.",
  "age.change": "Change the year",
  "age.confirmTooYoung": "Yes, {year} is right",
  "age.deleting": "Deleting...",
  "age.onHoldTitle": "This account is on hold",
  "age.onHoldBody":
    "This account already has tests, friends or a photo in it, so it can't be removed here. It stays locked until the people who run Exampeak look at it. Sign out to keep practising without an account.",
  "age.tooYoungTitle": "Practise without an account",
  "age.tooYoungBody":
    "Exampeak accounts are for students born in {year} or earlier, so we have not kept your details. You can still build a test, sit it and see every mistake without an account. Your results are kept on our server under a random code in this browser, not under your name.",

  // Privacy and terms
  "legal.privacy": "Privacy",
  "legal.terms": "Terms of use",
  "legal.signUpNotice": "By creating an account you accept the {terms}. The {privacy} says what we keep and how to delete it.",
  "legal.termsInline": "terms of use",
  "legal.privacyInline": "privacy page",
  // Read out after a link that opens in a new tab, such as the ones on the sign-up form.
  "legal.newTab": "(opens in a new tab)",

  // Forgotten password
  "auth.forgotPassword": "Forgot password?",
  "auth.resetTitle": "Reset your password",
  "auth.resetSubtitle": "Enter the email you signed up with, and we will send you a link to choose a new password.",
  "auth.resetSend": "Send the link",
  "auth.resetSending": "Sending...",
  "auth.resetSent":
    "If that email has an account, a link is on its way. Open it in this browser to choose a new password. It may take a minute, so check your spam folder too.",
  // A reset link opened in a different browser from the one that asked for it, such as on a phone.
  "auth.resetOtherBrowser":
    "That link only works in the browser where you asked for it, and it cannot be used again. To choose a new password on this device, ask for a new link below, then open it in this browser.",
  "auth.resetLinkExpired": "That link has expired or was used before. Ask for a new one here.",
  "auth.rememberedIt": "Remembered it?",
  "auth.newPasswordTitle": "Choose a new password",
  "auth.newPasswordSubtitle": "This is the password you will sign in with from now on.",
  "auth.newPasswordSaved": "Your password has been changed, and you are signed in.",
  "auth.goToDashboard": "Go to your dashboard",

  // A test in progress
  "exam.leaveConfirm":
    "Leave this test? Your answers are kept, and you can come back to it from the dashboard or the test builder.",
  "exam.leaveConfirmTimed":
    "Leave this test? Your answers are kept, and you can come back to it from the dashboard or the test builder. The timer keeps running while you are away.",
  "exam.leaveConfirmGuest":
    "Leave this test? Your answers are kept, and you can come back to it from the test builder.",
  "exam.leaveConfirmGuestTimed":
    "Leave this test? Your answers are kept, and you can come back to it from the test builder. The timer keeps running while you are away.",
  "exam.leaveConfirmEnded":
    "Leave this test? Your sign-in has ended, so your answers will be lost unless you sign in again first.",
  "exam.signOutConfirm":
    "You have a test in progress. Signing out deletes it and its answers from this browser. Sign out anyway?",
  "exam.signInEnded":
    "Your sign-in has ended. Your answers are still on this page. Sign in again to hand the test in.",
  "exam.resumeTitle": "You have a test in progress",
  // Counted by the paper's length, {n}: Russian says "из 21 вопроса" but "из 5 вопросов".
  "exam.resumeBody":
    "{title}: {answered} of {n} question answered. Starting a new test can replace it.|{title}: {answered} of {n} questions answered. Starting a new test can replace it.",
  "exam.resume": "Resume test",
  // The API's UNFINISHED_TEST_DAYS, which is 30 when it is not set.
  "exam.resumeDeleted": "An unfinished test is deleted after 30 days.",
  // The API says that a test this browser still holds is not there any more.
  "exam.gone": "This test no longer exists, so it can't be handed in. It was removed from this browser too.",
  // On every page but the exam's own: a paper whose time ran out while the
  // student was elsewhere is sent by itself, and this says what became of it.
  "exam.expiredTitle": "Time ran out on this test",
  "exam.expiredSent": "{title}: your answers were handed in.",
  "exam.seeResult": "See the result",
  // Only from an API that still refuses late tests.
  "exam.expiredBody": "{title}: its time ran out before it was handed in, so it can no longer be marked.",
  "exam.expiredStartBelow": "To start a new test, choose a subject and topics below.",

  // Test builder: what each difficulty can draw
  "builder.presetReady": "{available} of {asked} ready",
  "builder.customReady": "Questions in these topics: {available}",
  "builder.noneEasy": "No easy questions yet",
  "builder.noneMedium": "No medium questions yet",
  "builder.noneHard": "No hard questions yet",
  // {none} is one of the three lines above.
  "builder.levelMoved": "{none}, so the level is now {difficulty}.",
  // Test flow: the builder, the exam, the results and the history.
  // A string with "|" in it is one form per plural category, chosen by tn():
  // English has two (one, other), Russian three (one, few, many), and
  // Azerbaijani one, since a noun after a number stays singular there.
  "count.questions": "{n} question|{n} questions",
  "count.minutes": "{n} minute|{n} minutes",
  "count.topics": "{n} topic|{n} topics",
  "count.marks": "{n} mark|{n} marks",
  "count.words": "{n} word|{n} words",
  "count.mistakes": "{n} mistake|{n} mistakes",

  "difficulty.easy": "Easy",
  "difficulty.medium": "Medium",
  "difficulty.hard": "Hard",
  "difficulty.custom": "Custom",

  "topic.algebra": "Algebra",
  "topic.geometry": "Geometry",
  "topic.functions": "Functions and Graphs",
  "topic.probability": "Probability and Statistics",
  "topic.arithmetic": "Arithmetic",
  "topic.coordinate-geometry": "Coordinate Geometry",
  "topic.number-theory": "Number Theory",
  "topic.sets-logic": "Sets and Logic",
  "topic.grammar": "Grammar",
  "topic.vocabulary": "Vocabulary",
  "topic.reading": "Reading Comprehension",
  "topic.writing": "Writing",
  "topic.spelling": "Spelling",
  "topic.punctuation": "Punctuation",
  "topic.phonetics": "Phonetics",

  "test.errInvalid": "Those test settings were not accepted. Refresh the page and try again.",
  "test.errNotFound": "That test could not be found.",
  "test.errTooMany": "Too many tests were started from this connection. Wait a few minutes, then try again.",
  "test.errNotYours": "That test belongs to a different account.",
  "test.errNotSubmitted": "That test has not been handed in yet.",
  "test.errTimeExpired":
    "The time limit for this test ran out, so it can no longer be handed in. Start a new test to try again.",
  "test.errStillMarking": "This test is still being marked. Wait a moment, then send it again.",
  "test.errNoQuestions": "There are no questions in the bank for that subject, topic and difficulty yet.",

  "builder.title": "Create a mock test",
  "builder.loading": "Loading subjects...",
  "builder.lede":
    "Pick what you want to practise. Your score and your mistakes, with the right answers, are shown at the end, the same way a real exam works.",
  "builder.bankEmpty": "There are no questions in the bank yet. Add some from the {link} first.",
  "builder.bankEmptyLink": "admin dashboard",
  "builder.subject": "Subject",
  "builder.topics": "Topics",
  "builder.noQuestions": "no questions yet",
  // A topic card counts what the difficulty chosen below can draw on.
  "builder.topicCountAt": "{questions} ({difficulty})",
  "builder.topicNoneAt": "no questions on {difficulty}",
  // {n} is the percentage with its sign, written by formatPercent.
  "builder.lastScore": "Last score {n}",
  "builder.notTried": "Not tried yet",
  "builder.difficulty": "Difficulty",
  "builder.difficultyHint":
    "Easy, medium and hard set the number of questions and the timer for you. Medium also has easy questions, and hard has all three levels. Choose custom to set everything yourself.",
  // On the medium and hard cards: what their tests are made of.
  "builder.mixMedium": "Medium and easy questions",
  "builder.mixHard": "Hard, medium and easy questions",
  "builder.presetDetail": "{questions} in {minutes}",
  "builder.presetDetailPerPaper": "{questions} in {minutes} per paper",
  "builder.customPerPaper": "In a full mock, the count and timer are for each paper.",
  "builder.customDetail": "Choose the length and timer yourself",
  "builder.countLabel": "Number of questions",
  "builder.minutesLabel": "Time limit (minutes)",
  "builder.countRange": "Between {min} and {max}",
  "builder.minutesRange": "Between {min} and {max} minutes",
  "builder.untimed": "No timer - take as long as I need",
  "builder.ready": "{n} question ready|{n} questions ready",
  "builder.short": "- you asked for {requested}, but the bank only has {available} for this selection",
  "builder.shortTime": ", so you get {minutes}",
  "builder.noTopic": "Choose at least one topic.",
  "builder.building": "Building your test...",
  "builder.start": "Start mock test",
  "builder.summaryTitle": "Your test",
  "builder.summaryNote": "Answers and marks stay hidden until you submit, just like exam day.",
  // The full mock: Maths, English and the sector's language in one paper.
  "builder.fullMock": "Full mock",
  "builder.sector": "Sector",
  "builder.sectorHint":
    "A full mock has questions from Maths, English and your sector's language, in that order, from every topic. Choose your sector.",
  "builder.sector.az": "Azerbaijani sector",
  "builder.sector.ru": "Russian sector",
  "builder.mockMissing":
    "There are no {subject} questions yet, so for now this mock has questions from the other subjects only.",
  // A subject with nothing in the bank, such as one whose questions are still being collected.
  "builder.subjectEmpty": "There are no {subject} questions yet. They are being added, so try another subject for now.",
  "builder.customDifficulty": "Question difficulty",
  "builder.customDifficulty.mixed": "Mixed",
  "builder.customDifficultyHint": "Mixed takes every difficulty",

  "exam.loading": "Loading your test...",
  // One line that is cut short on a phone, so every language puts the subject
  // and topic first and the words "mock test" last.
  "exam.title": "{subject} - {topic} mock test",
  "exam.progress": "Question {current} of {total} - {answered} answered",
  "exam.untimed": "No time limit",
  "exam.remaining": "remaining",
  "exam.minutesLeft": "{n} minute left|{n} minutes left",
  "exam.short":
    "The question bank only had {questions} that matched, so this test is shorter than the {requested} you asked for.",
  "exam.shortStudent":
    "One question of this test is no longer available, so it has {questions}.|{n} questions of this test are no longer available, so it has {questions}.",
  "exam.palette": "Jump to question",
  "exam.dotAnswered": "Question {n}, answered",
  "exam.dotUnanswered": "Question {n}, not answered",
  "exam.questionNumber": "Question {n} of {total}.",
  "exam.diagram": "Question diagram",
  "exam.imageRetry": "Load the picture again",
  "exam.imageRemoved": "The author removed this picture.",
  "exam.options": "Answer options",
  "exam.yourAnswer": "Your answer",
  "exam.writtenPlaceholder": "Write your answer here. An AI will read and mark it when you submit.",
  "exam.shortPlaceholder": "Type your answer",
  "exam.numberIsEnough": "If the answer is a number, the number alone is enough.",
  "exam.timeUpFailed": "Time ran out, but the test could not be sent. {reason}",
  "exam.timeUpSafe": "Time is up. Your answers are safe and will be sent when the connection is back.",
  // Added after the reason when the browser could not store the test either.
  "exam.noRoom": "Keep this tab open and try again. This browser has no room to keep your answers.",
  "exam.newTest": "Start a new test",
  "exam.sending": "Sending...",
  "exam.retry": "Try sending again",
  "exam.previous": "Previous",
  "exam.next": "Next",
  "exam.marking": "Marking...",
  "exam.timeUpSending": "Time is up. Your test is being handed in.",
  // Another hand-in of the same paper (from before a reload, or another tab) is
  // still being marked, and this one is sent again on its own until it is done.
  "exam.stillMarking": "Still marking your test... Your answers stay on this page until the result is saved.",
  "exam.finish": "Finish and see results",
  // The header button, on every question, and the step it opens.
  "exam.finishEarly": "Finish test",
  "exam.selectAll": "Choose every right answer. There may be more than one.",
  "exam.passageOne": "Question {n} is about this text",
  "exam.passageRange": "Questions {first}–{last} are about this text",
  "exam.showText": "Show the text",
  "exam.hideText": "Hide the text",
  "exam.finishTitle": "Finish the test?",
  "exam.confirmUnanswered":
    "{n} question is still unanswered. You can go back to it, or submit the test as it is.|{n} questions are still unanswered. You can go back to them, or submit the test as it is.",
  "exam.allAnswered":
    "You have answered the {n} question. Submit it for marking?|You have answered all {n} questions. Submit them for marking?",
  "exam.goToUnanswered": "Go to question {n}",
  "exam.submitAnyway": "Submit anyway",
  "exam.submitNow": "Submit test",
  "exam.keepGoing": "Keep going",
  // Pausing a timed custom test. exam.paused stands where exam.remaining does, after the time left.
  "exam.pause": "Pause",
  "exam.pausing": "Pausing...",
  "exam.paused": "paused",
  "exam.pausedTitle": "Test paused",
  "exam.pausedBody": "The clock has stopped and your answers are kept. The questions come back when you continue.",
  "exam.unpause": "Continue the test",
  "exam.unpausing": "Continuing...",
  "exam.pauseFailed": "The test could not be paused, so the clock is still running. Try again in a moment.",
  "exam.resumeFailed": "The test could not be continued, so the clock is still stopped. Try again in a moment.",
  "exam.resumeUnknown":
    "We could not check the clock. It may be running again, so press Continue again now.",
  // A written answer's length against the most it may hold, shown as it nears
  // it. The form goes by the limit, which the noun follows ("4 000 символов");
  // {used} and {max} are both numbers written the site language's way.
  "exam.charCount": "{used} / {max} character|{used} / {max} characters",
  // Under a written answer that a paste or typing took over the limit. The
  // form goes by the limit, as in exam.charCount.
  "exam.answerCut":
    "Your answer was cut at {max} character, the longest an answer can be. The part that did not fit was left out.|Your answer was cut at {max} characters, the longest an answer can be. The part that did not fit was left out.",

  "results.title": "Results",
  "results.backToHistory": "Back to history",
  "results.loading": "Loading your results...",
  // The paper was handed in and its result is still being written: the page asks again until it is.
  "results.stillSaving": "Still saving your result...",
  // The word under "3/21", counted by the total: Russian reads it "3 из 21 балла".
  "results.marksUnit": "mark|marks",
  "results.completeSubject": "{subject} test complete",
  "results.complete": "Test complete",
  "results.summary": "{questions} in {time} - {mistakes} to review.",
  "results.durationMinutes": "{m}m {s}s",
  "results.durationSeconds": "{s}s",
  "results.newBest": "New personal best. Your previous best was {score}.",
  "results.firstTest": "First test that counts for your best score. From now on you try to beat it.",
  "results.bestSoFar": "Your best so far: {score} ({difficulty}).",
  // Level with the best: not a new best, which a tie used to be called.
  "results.matchedBest": "You matched your best so far: {score} ({difficulty}).",
  // On the result, and beside the date in the history.
  "results.late": "Handed in late",
  "results.lateNote": "This test came in after its time was up, so it does not count for your best score or your average.",
  "results.byTopic": "How you did by topic",
  "results.everyQuestion": "Every question",
  "results.onlyMistakes": "Show only my mistakes",
  "results.questionNumber": "Q{n}",
  "results.notCounted": "Not counted",
  "results.marksOf": "{score}/{n} mark|{score}/{n} marks",
  "results.notMarked": "Not marked",
  "results.fullMarks": "Full marks",
  "results.correct": "Correct",
  "results.partly": "Partly right",
  "results.wrong": "Wrong",
  "results.leftBlank": "Left blank",
  "results.markerLookedFor": "What the marker looked for",
  "results.correctAnswer": "Correct answer",
  "results.feedback": "Feedback from the AI:",
  "results.feedbackNote": "An AI marked this answer and it can be wrong. If the mark looks wrong, report the question.",
  "results.unmarkedNote":
    "This answer could not be marked just now, so it is not counted in your score either way.",
  // Instead of the one above, and of results.notScoredNote below, when the AI has marked
  // as many written answers as it may in one day, for all students together.
  "results.unmarkedDayNote":
    "Your answer is saved, but the AI has reached its limit for marking written answers today. This answer is not marked and is not counted in your score either way.",
  "results.notScoredDayNote":
    "Your written answers are saved, but the AI has reached its limit for marking written answers today, so this test has no score.",
  // A test where none of the answers could be marked: shown under a dash where the score would be,
  // and in place of the score on the history page. The two sentences after it are two lines, each
  // short enough to sit beside the dash, as the summary does beside a score.
  "results.notScored": "Not scored",
  "results.notScoredNote": "Your written answers could not be marked just now, so this test has no score.",
  "results.notScoredKept": "It stays in your history, but it does not count towards your best result or your progress.",
  "results.why": "Why:",
  // Asking ChatGPT about a mistake.
  "ai.hint": "Explain with AI sends the question and your answer, without your name, to an AI service (Gemini by Google, or ChatGPT by OpenAI).",
  "ai.explain": "Explain with AI",
  "ai.explainAria": "Explain question {n} with AI",
  "ai.thinking": "Thinking...",
  "ai.you": "You asked:",
  "ai.note": "Written by AI, which can be wrong. If it does not agree with the answer shown, report the question.",
  "ai.forgotten": "The AI no longer has what was said before.",
  "ai.full": "That is as many questions as you can ask about this one. Your teacher can help with the rest.",
  "ai.askLabel": "Still not clear? Ask about this question",
  "ai.askPlaceholder": "e.g. Why do we divide by 2?",
  "ai.send": "Ask",
  "ai.privacy": "What you write is sent to an AI service. Do not include your name or anything personal.",
  "ai.declined":
    "That could not be answered here. Ask about the question itself. If something is worrying you, talk to an adult you trust.",
  "ai.busy": "An answer to this question is still being written. Wait a moment, then press again.",
  "ai.tooMany": "You have asked for a lot of explanations in the last hour. Wait a while, then try again.",
  "ai.unavailable": "The AI explanation is not available just now. Try again later.",
  "ai.limit": "The AI has reached its usage limit for now. Try again later.",
  "ai.error": "Something went wrong while the AI was writing. Try again in a moment.",
  "ai.dailyLimit": "You have used today's AI explanations. Try again tomorrow.",
  "results.noMistakes": "No mistakes on this one. Nothing to review.",
  "results.another": "Take another test",

  "history.loading": "Loading your history...",
  "history.empty": "You have not finished a test yet.",
  "history.first": "Create your first mock test",
  "history.lede":
    "Your best result is highlighted. It accounts for difficulty and test length, not just the percentage.",
  "history.best": "Best test so far",
  "history.all": "All attempts",
  "history.climb": "Your climb",
  "history.climbNote": "Each point is a test, oldest on the left. The higher the point, the better the score, and the flag marks your best test.",
  "history.notCounted": "A test with a question that a student wrote, or with fewer than {n} questions, is a point here, but it does not count for your best test or on the Friends page.",
  "history.allSubjects": "All subjects",
  // The climb when it has nothing to draw: every test has no score, or was handed in late.
  "history.noneScored": "There are no points here yet.",

  "common.saving": "Saving...",
  "common.back": "Back",

  // Page not found
  "notFound.title": "Page not found",
  "notFound.body":
    "There is nothing at this address. The link may have a typing mistake in it, or the page may have moved.",
  "notFound.home": "Go to the home page",
  "notFound.dashboard": "Go to your dashboard",

  // Page titles, shown in the tab and the history as "<page> - Exampeak"
  "title.home": "Grade 9 mock tests",
  "title.description": "Exampeak generates Grade 9 mock tests from past-paper questions, marks them, and shows the right answer to every mistake.",
  "title.dashboard": "Dashboard",
  "title.signIn": "Sign in",
  "title.register": "Create account",
  "title.build": "Create a mock test",
  "title.exam": "Test in progress",
  "title.results": "Results",
  "title.history": "Test history",
  "title.friends": "Friends",
  "title.profile": "Profile and settings",
  "title.admin": "Admin dashboard",
  "title.notFound": "Page not found",
  "title.privacy": "Privacy",
  "title.terms": "Terms of use",
  "title.resetPassword": "Reset your password",
  // Tests students make, and reporting a question (18 Nov 2026)
  "topic.student-made": "Students' own questions",
  "title.friendPage": "Friend",
  "title.makeTest": "Make a test",
  "mytests.tabsLabel": "Friends and tests",
  "mytests.tabFriends": "Friends",
  "mytests.tabMine": "My tests",
  "mytests.tabCommunity": "Everyone's tests",
  "mytests.make": "Make a test",
  "mytests.mineTitle": "Tests you made",
  "mytests.mineEmpty": "You have not made a test yet. Write your own questions or pick some from the question bank, then share the test with your friends.",
  "mytests.communityTitle": "Tests published for everyone",
  "mytests.communityHint": "Made by students. If a question looks wrong, report it from your results and an admin will check it.",
  "mytests.communityEmpty": "Nobody has published a test yet. Make one and choose Everyone.",
  "mytests.more": "Show more tests",
  "mytests.loading": "Loading tests...",
  "mytests.by": "by {name}",
  "mytests.visibilityFriends": "Friends only",
  "mytests.visibilityPublic": "Everyone",
  "mytests.takenDown":
    "An admin took this test off the public list because of a mistake. You can correct it and use it yourself.",
  "mytests.untimed": "No time limit",
  "mytests.sit": "Take the test",
  "mytests.sitAria": "Take the test {title}",
  "mytests.starting": "Starting...",
  "mytests.edit": "Edit",
  "mytests.editAria": "Edit {title}",
  "mytests.delete": "Delete",
  "mytests.deleteAria": "Delete {title}",
  "mytests.deleteConfirm": "Delete \"{title}\"? Anyone who has already taken it keeps their result.",
  // Added to the question above when the test has pictures of the student's own.
  "mytests.deletePictures": "Its pictures disappear for everyone who has taken it.",
  "mytests.deleteYes": "Yes, delete",
  "mytests.deleteNo": "Keep",
  "mytests.seeTests": "See {name}'s tests",
  "mytests.unavailable": "Tests made by students need real accounts, and the server is not connected to the database yet.",
  "mytests.error.gone": "That test is no longer there, or it is not shared with you.",
  "mytests.error.noQuestions": "None of this test's questions can be taken any more.",
  "mytests.error.tooMany": "You can keep up to 30 tests. Delete one to make another.",
  "mytests.error.tooManyPictures": "You have added a lot of pictures in the last hour. Wait a while, then try again.",
  "friendPage.back": "Back to friends",
  "friendPage.testsTitle": "Tests {name} made",
  "friendPage.empty": "{name} has not made a test yet.",
  "friendPage.notFriends": "That student is not one of your friends.",
  "friendPage.loading": "Loading...",
  "maker.titleNew": "Make a test",
  "maker.titleEdit": "Edit your test",
  "maker.lede": "Write your own questions, pick some from the question bank, or both. Whoever takes the test sees the questions, never the answers, until they hand it in.",
  "maker.detailsTitle": "About the test",
  "maker.testTitle": "Title",
  "maker.subject": "Subject",
  "maker.difficulty": "Difficulty",
  "maker.timeLimit": "Time limit",
  "maker.timed": "Timed",
  "maker.minutes": "Minutes",
  "maker.whoTitle": "Who can take it",
  "maker.friendsOnly": "My friends",
  "maker.friendsOnlyHint": "Only your friends see it, on your page.",
  "maker.everyone": "Everyone",
  "maker.everyoneHint": "Listed under Everyone's tests for all students. Anyone who takes it can report a question that is wrong.",
  "maker.everyoneShows":
    "Next to this test, students who are not your friends see only your username, @{username}, not your name or photo. You can change your username in your profile.",
  "maker.questionsTitle": "Questions",
  "maker.questionsEmpty": "No questions yet. Write one, or add some from the question bank.",
  "maker.writeQuestion": "Write a question",
  "maker.addFromBank": "Add from the question bank",
  "maker.questionN": "Question {n}",
  "maker.fromBank": "From the question bank",
  "maker.bankGone": "This question is no longer in the bank and will be left out.",
  "maker.moveUp": "Move up",
  "maker.moveDown": "Move down",
  "maker.remove": "Remove",
  "maker.removeConfirm": "Remove this question? What you wrote in it will be lost.",
  "maker.removeConfirmPicture": "Its picture disappears for everyone who has taken the test.",
  "maker.type": "Answer type",
  "maker.typeChoice": "One right option",
  "maker.typeMulti": "Several right options",
  "maker.typeShort": "Short answer",
  "maker.prompt": "Question",
  "maker.promptHint": "Type maths as plain text and it is shown as a formula: (x+1)/(x−1), √(12+4√5), x².",
  "maker.preview": "How it will look",
  "maker.options": "Options",
  // After "Options" on a phone, in place of the word beside each circle.
  "maker.tickRight": "(tick the right one)",
  "maker.tickAllRight": "(tick every right one)",
  "maker.optionN": "Option {letter}",
  "maker.addOption": "Add an option",
  "maker.removeOption": "Remove option {letter}",
  "maker.rightOption": "Right",
  "maker.rightOptionAria": "Option {letter} is right",
  "maker.answer": "Right answer",
  "maker.answerHint": "Without units or signs: 115, not 115°. Equal forms such as 0.2 and 1/5 are both marked right.",
  "maker.explanation": "Explanation (optional)",
  "maker.explanationHint": "Shown with the answer after the test.",
  "maker.picture": "Picture (optional)",
  "maker.addPicture": "Add a picture",
  "maker.changePicture": "Change the picture",
  "maker.removePicture": "Remove the picture",
  "maker.uploading": "Uploading...",
  "maker.pictureAlt": "Picture for question {n}",
  "maker.pictureHint": "PNG, JPG or WebP, up to 15 MB.",
  "maker.leaveConfirm": "Leave without saving? The changes to this test will be lost.",
  "maker.pictureNotImage": "That file is not a PNG, JPG or WebP picture. Choose an image file.",
  "maker.pictureTooBig": "That picture is bigger than 15 MB. Choose a smaller one.",
  "maker.save": "Save the test",
  "maker.saving": "Saving...",
  "maker.saved": "Saved.",
  "maker.changedElsewhere": "This test was changed in another tab or on another device after you opened it here.",
  "maker.saveAnyway": "Save this version anyway",
  "maker.openNewer": "Open the newer version",
  "maker.back": "Back to my tests",
  "maker.limitReached": "A test can have at most 30 questions.",
  "maker.bankTitle": "The question bank",
  "maker.bankTopic": "Topic",
  "maker.bankAllTopics": "All topics",
  "maker.bankSearch": "Search",
  "maker.bankSearchPlaceholder": "Words in the question",
  "maker.bankHint": "You see each question without its answer, as the person taking your test will.",
  "maker.bankEmpty": "No questions match.",
  "maker.bankCut": "Showing {shown} of {total}. Choose a topic or search to find the rest.",
  "maker.bankLoading": "Loading questions...",
  "maker.add": "Add",
  "maker.added": "Added",
  "maker.close": "Close",
  "maker.check.title": "Give the test a title.",
  "maker.check.none": "Add at least one question.",
  "maker.check.prompt": "Question {n}: write the question.",
  "maker.check.options": "Question {n}: fill in at least two options.",
  "maker.check.repeated": "Question {n}: two options are the same.",
  "maker.check.right": "Question {n}: mark the right answer.",
  "maker.check.answer": "Question {n}: write the right answer.",
  "maker.check.tooLong": "This test has too much text. Shorten some questions or explanations, or split it into two tests.",
  "maker.signedOut": "Sign in to make a test and share it with your friends.",
  "maker.draftKept": "You are signed out. Your test is kept in this tab and comes back when you sign in again.",
  "report.button": "Report a problem",
  "report.buttonAria": "Report a problem with question {n}",
  "report.title": "What is wrong with this question?",
  "report.reason.wrong-answer": "The right answer shown is wrong",
  "report.reason.no-correct-answer": "None of the options is right",
  "report.reason.impossible": "It cannot be solved",
  "report.reason.unclear": "It is unclear or has a typo",
  "report.reason.other": "Something else",
  "report.details": "Details (optional)",
  "report.send": "Send report",
  "report.sending": "Sending...",
  "report.cancel": "Cancel",
  "report.sent": "Reported. Thank you, an admin will check it.",
  "report.already": "You reported this question.",
  "report.error.tooMany": "You have sent a lot of reports in the last hour. Wait a while, then try again."
} as const;

export type TranslationKey = keyof typeof en;

type Dictionary = Record<TranslationKey, string>;

const ru: Dictionary = {
  "nav.home": "Главная",
  "nav.dashboard": "Главная",
  "nav.newTest": "Новый тест",
  "nav.history": "История",
  "nav.profileSettings": "Профиль и настройки",
  "nav.profile": "Профиль",
  "nav.signIn": "Войти",
  "nav.signOut": "Выйти",
  "nav.admin": "Панель администратора",
  "nav.menu": "Меню",
  "footer.tagline": "Exampeak - пробные тесты для 9 класса",

  "main.greeting": "С возвращением",
  "main.greetingNew": "Добро пожаловать",
  "main.greetingGuest": "Добро пожаловать в Exampeak",
  "main.eyebrow": "Подготовка к выпускным экзаменам 9 класса",
  "main.startPractice": "Начать пробный тест",
  "main.noAccountNeeded": "Аккаунт не нужен",
  "main.subjectsTitle": "Сразу к предмету",
  "main.lede":
    "Составьте пробный тест из заданий прошлых лет, пройдите его целиком и в конце увидите свой балл и все ошибки с правильными ответами.",
  "main.createTest": "Создать пробный тест",
  "main.createTestBody":
    "Выберите предмет и темы, уровень сложности или задайте свою длину и таймер.",
  "main.history": "История тестов",
  "main.historyBody": "Все пройденные тесты, ваш лучший результат и допущенные ошибки.",
  "main.friends": "Друзья",
  "main.friendsBody": "Добавляйте друзей по почте или имени пользователя и сравнивайте результаты.",
  "main.soon": "Скоро",
  "main.guestBanner":
    "Вы проходите тесты как гость. Создайте аккаунт, чтобы история сохранялась на любом устройстве.",
  "main.testsTaken": "Пройдено тестов",
  "main.bestScore": "Лучший результат",
  "main.noTests": "Пока нет тестов",
  "main.climb": "Ваш подъём",
  "main.lastTest": "Последний тест",
  "main.practiseNext": "Что повторить",
  "main.seeHistory": "Все тесты",

  "subject.math": "Математика",
  "subject.english": "Английский язык",
  "subject.russian": "Русский язык",
  "subject.azerbaijani": "Азербайджанский язык",
  "subject.mock-az": "Полный пробный тест (азербайджанский сектор)",
  "subject.mock-ru": "Полный пробный тест (русский сектор)",
  "subject.sectorOnly.ru": "Только для русского сектора",
  "subject.sectorOnly.az": "Только для азербайджанского сектора",

  // Header and dashboard
  "nav.themeToDark": "Включить тёмную тему",
  "nav.themeToLight": "Включить светлую тему",
  "main.profileBody": "Имя, фото и вход, а также язык сайта и тема.",

  "landing.logIn": "Войти",
  "landing.signUp": "Создать аккаунт",
  "landing.label": "ПОДГОТОВКА К ЭКЗАМЕНАМ 9 КЛАССА",
  "landing.titleLead": "Достигните своей",
  "landing.titlePeak": "вершины.",
  "landing.intro":
    "Exampeak помогает девятиклассникам готовиться к выпускным экзаменам: пробные тесты и подробные результаты.",
  "landing.introMore":
    "Тренируйтесь по предметам и уровням сложности, находите слабые темы и следите за своим прогрессом.",
  "landing.mockTests": "Пробные тесты",
  "landing.mockTestsBody":
    "Составляйте тренировочные тесты по предмету, теме и сложности из заданий в формате экзамена 9 класса.",
  "landing.dailyQuizzes": "Ежедневные викторины",
  "landing.dailyQuizzesBody":
    "Проходите новые задания каждый день: с каждым разом они становятся сложнее.",
  "landing.trackProgress": "Ваш прогресс",
  "landing.stepBuild": "Составьте тест из заданий прошлых лет",
  "landing.stepSit": "Пройдите его целиком",
  "landing.stepSitBody":
    "Ответьте на все вопросы за один подход, как на настоящем экзамене. Результат и правильные ответы появятся только в конце.",
  "landing.stepReview": "Разберите каждую ошибку с правильным ответом",
  "landing.trackProgressBody":
    "Смотрите свои баллы, историю тестов и ошибки, чтобы понять, над чем ещё стоит поработать.",
  "landing.closing":
    "Всё в одном месте: тренируйтесь, следите за прогрессом и уверенно готовьтесь к выпускным экзаменам 9 класса.",

  "settings.account": "Аккаунт",
  "settings.appearance": "Внешний вид",
  "settings.theme": "Тема",
  "settings.themeLight": "Светлая",
  "settings.themeDark": "Тёмная",
  "settings.language": "Язык",
  "settings.languageHint": "Меняет язык сайта сразу.",
  "settings.deviceHint": "Сохраняется на этом устройстве, поэтому работает и без аккаунта.",
  "settings.signedOut": "Войдите, чтобы изменить имя, фото или пароль.",
  "settings.notConfigured":
    "Аккаунты пока не подключены, так как Supabase не настроен.",

  "profile.title": "Профиль и настройки",
  "profile.subtitle": "Ваш аккаунт и то, как сайт выглядит на этом устройстве.",
  "profile.loading": "Загружаем профиль...",
  "profile.unavailable":
    "Изменения имени, фото и аккаунта сейчас нельзя сохранить: сервер ещё не подключён к базе данных.",
  "profile.retry": "Попробовать снова",
  "profile.memberSince": "Аккаунт создан",
  "profile.cancel": "Отмена",

  "profile.photo": "Фото профиля",
  "profile.photoHint": "Подойдёт любое фото. Перед загрузкой оно обрезается до квадрата и уменьшается.",
  "profile.uploadPhoto": "Загрузить фото",
  "profile.changePhoto": "Сменить фото",
  "profile.removePhoto": "Удалить фото",
  "profile.savePhoto": "Сохранить фото",
  "profile.preparing": "Подготовка...",
  "profile.removing": "Удаление...",
  "profile.previewHint": "Так будет выглядеть новое фото. Сохраните его, чтобы использовать.",
  "profile.photoSaved": "Фото обновлено.",
  "profile.photoRemoved": "Фото удалено.",
  "profile.photoNotImage": "Этот файл не изображение. Выберите фото.",
  "profile.photoTooLarge": "Файл слишком большой. Выберите фото меньше 15 МБ.",
  "profile.photoUnreadable": "Не удалось открыть это изображение. Попробуйте JPG или PNG.",

  "profile.details": "Ваши данные",
  "profile.name": "Имя",
  "profile.email": "Электронная почта",
  "profile.emailHint": "Мы отправим ссылку на новый адрес. Адрес изменится только после того, как вы её откроете.",
  "profile.nameSaved": "Имя обновлено.",

  "profile.signInMethods": "Способы входа",
  "profile.methodsHint": "Каким бы способом вы ни вошли, это один и тот же аккаунт с той же историей.",
  "profile.methodEmail": "Почта и пароль",
  "profile.methodEmailOff": "Задайте пароль ниже, чтобы входить и по адресу электронной почты.",
  "profile.methodGoogleOff": "Подключите Google, чтобы входить в одно касание.",
  "profile.connected": "Подключено",
  "profile.connectGoogle": "Подключить Google",
  "profile.disconnectGoogle": "Отключить",
  "profile.openingGoogle": "Открываем Google...",
  "profile.disconnectConfirm":
    "Отключить Google? После этого для входа понадобятся почта и пароль.",
  "profile.googleConnected": "Google подключён. В следующий раз можно войти через него.",
  "profile.googleDisconnected": "Google отключён.",

  "profile.password": "Пароль",
  "profile.passwordHint": "Не меньше 8 символов, хотя бы одна буква и одна цифра.",
  "profile.passwordGoogleOnly":
    "Вы входите через Google. Если задать пароль, можно будет входить и по адресу электронной почты.",
  "profile.newPassword": "Новый пароль",
  "profile.confirmPassword": "Повторите новый пароль",
  "profile.savePassword": "Сохранить пароль",
  "profile.passwordSaved": "Пароль обновлён.",
  "profile.passwordMismatch": "Пароли не совпадают.",

  "profile.deleteTitle": "Удаление аккаунта",
  "profile.deleteBody":
    "Ваш профиль, фото, список друзей, все пройденные тесты и тесты, которые вы создали, будут удалены навсегда. Пройти созданные вами тесты больше никто не сможет; у тех, кто уже прошёл такой тест, результат останется. Это нельзя отменить.",
  "profile.deleteStart": "Удалить аккаунт",
  "profile.deleteConfirmLabel": "Для подтверждения введите свой адрес электронной почты",
  "profile.deleteConfirm": "Удалить аккаунт навсегда",
  "profile.deleting": "Удаление...",
  "profile.deleteMismatch": "Это не совпадает с вашим адресом электронной почты.",
  "profile.deletedTitle": "Ваш аккаунт удалён",
  "profile.deletedBody":
    "Ваш профиль, фото и история тестов удалены. Вы по-прежнему можете проходить тесты как гость.",
  "profile.backHome": "На главную",

  // Friends
  "friends.title": "Друзья",
  "friends.subtitle":
    "Добавляйте друзей по электронной почте или имени пользователя и сравнивайте результаты тестов.",
  "friends.signedOut": "Войдите, чтобы добавлять друзей и сравнивать прогресс.",
  "friends.unavailable":
    "Для друзей нужны настоящие аккаунты, а сервер пока не подключён к базе данных.",
  "friends.loading": "Загружаем друзей...",
  "friends.retry": "Попробовать снова",

  "friends.addTitle": "Добавить друга",
  "friends.addLabel": "Почта или имя пользователя",
  "friends.addPlaceholder": "Почта или @имя_пользователя",
  "friends.addHint":
    "У этого человека уже должен быть аккаунт Exampeak. Он увидит ваш запрос и сможет принять или отклонить его.",
  "friends.send": "Отправить запрос",
  "friends.sending": "Отправляем...",
  "friends.sent": "Запрос отправлен: {name}. Вы станете друзьями, когда его примут.",
  "friends.nowFriends": "Вы и {name} теперь друзья: этот человек уже присылал вам запрос.",

  "friends.error.invalidLookup": "Введите адрес электронной почты или имя пользователя без пробелов.",
  "friends.error.yourself": "Это ваш собственный аккаунт. Добавьте кого-нибудь другого.",
  "friends.error.noAccount": "Нет аккаунта Exampeak с такой почтой или таким именем пользователя.",
  "friends.error.alreadyFriends": "Вы уже друзья.",
  "friends.error.alreadyRequested": "Вы уже отправили запрос. Ответа пока нет.",
  "friends.error.blocked": "Этому аккаунту нельзя отправить запрос.",
  "friends.error.gone": "Этого запроса больше нет. Список обновлён.",
  "friends.error.tooManyLookups": "Вы искали слишком много людей за короткое время. Подождите немного и попробуйте снова.",
  "friends.error.friendGone": "Вы уже не друзья с этим человеком. Список обновлён.",

  "friends.incomingTitle": "Запросы к вам",
  "friends.outgoingTitle": "Ждут ответа",
  "friends.accept": "Принять",
  "friends.decline": "Отклонить",
  "friends.cancel": "Отменить запрос",
  "friends.acceptAria": "Принять запрос: {name}",
  "friends.declineAria": "Отклонить запрос: {name}",
  "friends.cancelAria": "Отменить запрос: {name}",
  "friends.removeAria": "Удалить из друзей: {name}",

  "friends.listTitle": "Ваши друзья",
  "friends.empty": "Друзей пока нет. Добавьте кого-нибудь выше по почте или имени пользователя.",
  "friends.since": "Друзья с",
  "friends.remove": "Удалить",
  "friends.removeConfirm": "Удалить из друзей: {name}? Вы перестанете видеть прогресс друг друга.",
  "friends.removeYes": "Да, удалить",
  "friends.removeNo": "Оставить",

  "friends.compareCaption": "Сравнение прогресса: вы и {name}",
  "friends.you": "Вы",
  "friends.testsTaken": "Пройдено тестов",
  "friends.bestScore": "Лучший результат",
  "friends.average": "Средний результат",
  "friends.lastActive": "Последний тест",
  "friends.notCounted": "Тесты с вопросом, который написал ученик, в этих числах не учитываются.",

  // Profile and username
  "profile.nameEmpty": "Введите имя.",
  "profile.nameTooShort": "Слишком короткое имя.",
  "profile.nameTooLong": "Слишком длинное имя.",
  "profile.nameReserved": "Это имя можно принять за имя того, кто ведёт Exampeak. Выберите другое.",

  "profile.emailTitle": "Адрес электронной почты",
  "profile.newEmail": "Новый адрес электронной почты",
  "profile.changeEmail": "Сменить адрес",
  "profile.sendingEmail": "Отправка...",
  "profile.emailEmpty": "Введите адрес электронной почты.",
  "profile.emailInvalid": "Это не похоже на адрес электронной почты.",
  "profile.emailSame": "Это уже ваш адрес электронной почты.",
  "profile.emailPending":
    "Мы отправили ссылку для подтверждения на {email}. Откройте письмо и нажмите на ссылку. Адрес изменится только после этого, а до тех пор входите с адресом {current}.",
  "profile.emailPendingNote":
    "Для безопасности ещё одна ссылка может прийти на ваш текущий адрес. Откройте и её.",
  "profile.emailPendingFix": "Ошиблись? Введите правильный адрес ниже и отправьте снова.",
  "profile.emailResend": "Отправить ссылку ещё раз",
  "profile.emailResent": "Мы ещё раз отправили ссылку на {email}.",
  "profile.emailChanged": "Теперь ваш адрес электронной почты: {email}.",
  "profile.emailGoogleOnly":
    "Ваш адрес электронной почты взят из аккаунта Google. Сначала задайте пароль ниже, и тогда сможете изменить адрес здесь.",

  "profile.passwordEmpty": "Введите пароль.",
  "profile.passwordTooShort": "Используйте не меньше 8 символов.",
  "profile.passwordNeedsMix": "Добавьте хотя бы одну букву и одну цифру.",
  "profile.showPassword": "Показать",
  "profile.hidePassword": "Скрыть",
  "profile.showPasswordAria": "Показать пароль",
  "profile.hidePasswordAria": "Скрыть пароль",

  "profile.errEmailTaken": "Этот адрес электронной почты уже используется другим аккаунтом.",
  "profile.errEmailInvalid": "Это не похоже на настоящий адрес электронной почты.",
  "profile.errEmailNotAllowed": "На этот адрес пока нельзя отправлять письма. Попробуйте другой.",
  "profile.errSamePassword": "Это уже ваш пароль. Выберите другой.",
  "profile.errWeakPassword": "Слишком слабый пароль. Используйте не меньше 8 символов, с буквой и цифрой.",
  "profile.errReauth": "В целях безопасности выйдите и войдите снова, а затем повторите.",
  "profile.errRateLimit": "Слишком много попыток. Подождите минуту и попробуйте снова.",
  "profile.errSignInAgain": "Ваш вход завершился. Войдите снова, чтобы продолжить.",
  "profile.errNetwork": "Не удалось связаться с сервером. Проверьте подключение к интернету и попробуйте снова.",
  "profile.errGoogleTaken": "Этот аккаунт Google уже подключён к другому аккаунту Exampeak.",
  "profile.errLinkingOff": "Подключение Google к уже существующему аккаунту пока не включено.",
  "profile.errOnlyWay": "Google — единственный способ входа в этот аккаунт, поэтому его нельзя отключить.",
  "profile.errGoogleOff": "Вход через Google пока не включён.",
  "profile.errLinkCancelled": "Подключение Google отменено, ничего не изменилось.",
  "profile.errLinkExpired": "Срок действия ссылки истёк, или она уже использована.",
  "profile.errNotConfigured": "Аккаунты пока не включены: Supabase не подключён.",
  "profile.errPhotoSize": "Это фото слишком большое. Размер должен быть не больше 2 МБ.",
  "profile.errPhotoType": "Подойдут только фото в формате JPG, PNG или WebP.",
  "profile.errPhotoEmpty": "Это фото пустое.",
  "profile.errPhotoMissing": "Выберите фото для загрузки.",
  "profile.errGeneric": "Что-то пошло не так. Попробуйте ещё раз чуть позже.",

  "profile.username": "Имя пользователя",
  "profile.usernameRules":
    "От 3 до 20 символов: латинские буквы a-z, цифры, _ и точка. Должно начинаться с буквы. По этому имени вас находят друзья.",
  "profile.usernameEmpty": "Введите имя пользователя.",
  "profile.usernameTooShort": "Используйте не меньше 3 символов.",
  "profile.usernameTooLong": "Используйте не больше 20 символов.",
  "profile.usernameBadChars": "Можно использовать только латинские буквы a-z, цифры, _ и точку.",
  "profile.usernameBadStart": "Имя должно начинаться с буквы.",
  "profile.usernameReserved": "Это имя зарезервировано. Выберите другое.",
  "profile.usernameTaken": "Это имя пользователя занято.",
  "profile.usernameInvalid": "Это имя пользователя нельзя использовать. Нужны 3–20 символов: буквы, цифры, _ или точка.",
  "profile.usernameAvailable": "@{username} свободно.",
  "profile.usernameChecking": "Проверяем...",
  "profile.usernameYours": "Это ваше текущее имя пользователя.",
  "profile.usernameCheckFailed": "Не удалось проверить, свободно ли оно. Вы всё равно можете его сохранить.",
  "profile.usernameCheckSignIn": "Войдите снова, чтобы проверить, свободно ли оно.",
  "profile.usernameSaved": "Имя пользователя обновлено.",
  "profile.detailsSaved": "Данные обновлены.",
  "profile.saveDetails": "Сохранить изменения",

  // Sign-in and sign-up
  "app.loading": "Загружаем Exampeak...",
  "auth.unchecked":
    "Не удалось проверить ваш вход. Вы не вышли из аккаунта, и незаконченный тест сохранён. Попробуйте снова через минуту.",
  "auth.loginTitle": "С возвращением",
  "auth.loginSubtitle": "Войдите, чтобы вернуться к своей истории и лучшему результату.",
  "auth.newHere": "Впервые здесь?",
  "auth.createAccountLink": "Создать аккаунт",
  "auth.guestTest": "Пройти тест как гость",
  "auth.orEmailSignIn": "или войдите по электронной почте",
  "auth.passwordPlaceholder": "Ваш пароль",
  "auth.enterPassword": "Введите пароль.",
  "auth.signingIn": "Входим...",
  "auth.checkEmailTitle": "Проверьте почту",
  "auth.checkEmailBody":
    "Если адрес {email} здесь новый, мы отправили на него ссылку для подтверждения. Откройте её, чтобы завершить создание аккаунта.",
  "auth.checkEmailNote": "Ссылка действует 24 часа: если прошло больше, зарегистрируйтесь снова с той же почтой.",
  "auth.checkEmailHaveAccount":
    "Если с этим адресом у вас уже есть аккаунт, ссылка не придёт. Войдите или задайте новый пароль.",
  "auth.setNewPassword": "Задать новый пароль",
  "auth.emailConfirmed": "Ваш адрес почты подтверждён. Войдите здесь.",
  "auth.otherLinkNext": "Эта ссылка сработала. Теперь откройте ссылку в другом письме.",
  "auth.registerTitle": "Создайте аккаунт",
  "auth.registerSubtitle": "Ваши тесты, история и лучший результат сохраняются и доступны на любом устройстве.",
  "auth.haveAccount": "Уже есть аккаунт?",
  "auth.signInToSeeTests": "Уже есть аккаунт? Войдите, чтобы увидеть свои тесты.",
  "auth.orEmailSignUp": "или зарегистрируйтесь по электронной почте",
  "auth.namePlaceholder": "Ваше имя",
  "auth.newPasswordPlaceholder": "Не меньше 8 символов",
  "auth.creatingAccount": "Создаём аккаунт...",
  "auth.createAccount": "Создать аккаунт",
  "auth.strengthWeak": "Слабый",
  "auth.strengthFair": "Средний",
  "auth.strengthStrong": "Надёжный",
  "auth.continueGoogle": "Продолжить с Google",
  "auth.asideTitle": "Тренируйтесь в формате настоящего экзамена и узнайте, что именно нужно подтянуть.",
  "auth.asidePoint1": "Пробные тесты из настоящих заданий прошлых лет",
  "auth.asidePoint2": "Мгновенная проверка и правильный ответ к каждой ошибке",
  "auth.asidePoint3": "История и лучший результат сохраняются в вашем аккаунте",
  "auth.errWrongPassword": "Почта и пароль не совпадают. Проверьте их и попробуйте снова.",
  "auth.errNotConfirmed": "Сначала подтвердите адрес электронной почты: ссылка в письме, которое мы отправили.",
  "auth.errAccountExists": "Аккаунт с этой почтой уже есть. Попробуйте войти.",
  "auth.errUnavailable": "Не удалось связаться с сервером. Попробуйте ещё раз чуть позже.",
  "auth.errSetupFailed": "Сейчас не удалось создать аккаунт. Попробуйте ещё раз чуть позже.",
  "auth.errGoogleCancelled": "Вход через Google отменён. Попробуйте снова или войдите по почте и паролю.",
  "auth.errSignInLinkExpired":
    "Срок действия ссылки истёк, или она уже использована. Войдите или зарегистрируйтесь снова, чтобы получить новую.",
  "auth.errNotFinished": "Вход не завершился. Попробуйте снова.",
  "auth.birthYear": "Год рождения",
  "auth.birthYearHint": "Аккаунты — для учеников, родившихся в {year} году или раньше. Мы храним только год.",
  "auth.errBirthYear": "Введите год рождения четырьмя цифрами.",
  "auth.checkYear": "Вы родились в {year} году. Верно?",
  "auth.checkYearYes": "Да",
  "auth.checkYearNo": "Нет, изменить",
  "claim.question":
    "Здесь без аккаунта пройден {n} тест. Это были вы?|Здесь без аккаунта пройдено {n} теста. Они ваши?|Здесь без аккаунта пройдено {n} тестов. Они ваши?",
  "claim.yes": "Да, добавить",
  "claim.no": "Нет",
  "age.title": "В каком году вы родились?",
  "age.subtitle": "Аккаунты Exampeak — для учеников от {age} лет. Мы храним только год, а не дату рождения.",
  "age.notice":
    "Если вы родились после {year} года, мы покажем вам год ещё раз для проверки, а затем удалим этот новый аккаунт. Тесты, пройденные до входа, сохранятся.",
  "age.continue": "Продолжить",
  "age.saving": "Проверяем...",
  "age.errFailed": "Сейчас не удалось сохранить год рождения. Попробуйте ещё раз чуть позже.",
  "age.checkTitle": "Год рождения {year} — верно?",
  "age.checkBody":
    "Аккаунты Exampeak — для учеников, родившихся в {latest} году или раньше. Если {year} — верно, этот новый аккаунт будет удалён, а заниматься можно и без аккаунта. Тесты, пройденные до входа, останутся как есть.",
  "age.change": "Изменить год",
  "age.confirmTooYoung": "Да, {year} — верно",
  "age.deleting": "Удаляем...",
  "age.onHoldTitle": "Этот аккаунт приостановлен",
  "age.onHoldBody":
    "В этом аккаунте уже есть тесты, друзья или фото, поэтому удалить его здесь нельзя. Он останется заблокированным, пока его не проверят люди, которые ведут Exampeak. Выйдите, чтобы и дальше заниматься без аккаунта.",
  "age.tooYoungTitle": "Занимайтесь без аккаунта",
  "age.tooYoungBody":
    "Аккаунты Exampeak — для учеников, родившихся в {year} году или раньше, поэтому мы не сохранили ваши данные. Без аккаунта вы всё равно можете составить тест, пройти его и увидеть все ошибки. Результаты хранятся на нашем сервере под случайным кодом из этого браузера, а не под вашим именем.",

  // Privacy and terms
  "legal.privacy": "Конфиденциальность",
  "legal.terms": "Условия использования",
  "legal.signUpNotice":
    "Создавая аккаунт, вы принимаете {terms}. На странице {privacy} написано, что мы храним и как это удалить.",
  "legal.termsInline": "условия использования",
  "legal.privacyInline": "о конфиденциальности",
  "legal.newTab": "(откроется в новой вкладке)",

  // Forgotten password
  "auth.forgotPassword": "Забыли пароль?",
  "auth.resetTitle": "Сброс пароля",
  "auth.resetSubtitle": "Введите почту, с которой вы регистрировались, и мы пришлём ссылку, чтобы задать новый пароль.",
  "auth.resetSend": "Отправить ссылку",
  "auth.resetSending": "Отправляем...",
  "auth.resetSent":
    "Если с этой почтой есть аккаунт, ссылка уже в пути. Откройте её в этом браузере, чтобы задать новый пароль. Письмо может прийти не сразу, проверьте и папку «Спам».",
  "auth.resetOtherBrowser":
    "Эта ссылка работает только в том браузере, где вы её запросили, и использовать её снова нельзя. Чтобы задать новый пароль на этом устройстве, запросите новую ссылку ниже и откройте её в этом браузере.",
  "auth.resetLinkExpired": "Срок действия ссылки истёк, или она уже использована. Запросите новую здесь.",
  "auth.rememberedIt": "Вспомнили пароль?",
  "auth.newPasswordTitle": "Задайте новый пароль",
  "auth.newPasswordSubtitle": "С этим паролем вы будете входить с этого момента.",
  "auth.newPasswordSaved": "Пароль изменён, и вы вошли в аккаунт.",
  "auth.goToDashboard": "Перейти на главную",

  // A test in progress
  "exam.leaveConfirm":
    "Выйти из теста? Ваши ответы сохранятся, и вы сможете вернуться к нему с главной страницы или со страницы создания теста.",
  "exam.leaveConfirmTimed":
    "Выйти из теста? Ваши ответы сохранятся, и вы сможете вернуться к нему с главной страницы или со страницы создания теста. Таймер продолжает идти, пока вас нет.",
  "exam.leaveConfirmGuest":
    "Выйти из теста? Ваши ответы сохранятся, и вы сможете вернуться к нему со страницы создания теста.",
  "exam.leaveConfirmGuestTimed":
    "Выйти из теста? Ваши ответы сохранятся, и вы сможете вернуться к нему со страницы создания теста. Таймер продолжает идти, пока вас нет.",
  "exam.leaveConfirmEnded":
    "Выйти из теста? Вход в аккаунт завершён, поэтому ваши ответы пропадут, если сначала не войти снова.",
  "exam.signOutConfirm":
    "У вас есть незаконченный тест. При выходе из аккаунта он и ответы удалятся из этого браузера. Всё равно выйти?",
  "exam.signInEnded":
    "Вход в аккаунт завершён. Ваши ответы всё ещё на этой странице. Войдите снова, чтобы сдать тест.",
  "exam.resumeTitle": "У вас есть незаконченный тест",
  "exam.resumeBody":
    "{title}: отвечено {answered} из {n} вопроса. Если начать новый тест, он может заменить этот.|{title}: отвечено {answered} из {n} вопросов. Если начать новый тест, он может заменить этот.|{title}: отвечено {answered} из {n} вопросов. Если начать новый тест, он может заменить этот.",
  "exam.resume": "Продолжить тест",
  "exam.resumeDeleted": "Незаконченный тест удаляется через 30 дней.",
  "exam.gone": "Этого теста больше нет, поэтому сдать его нельзя. Из этого браузера он тоже удалён.",
  "exam.expiredTitle": "Время на этот тест вышло",
  "exam.expiredSent": "{title}: ваши ответы сданы.",
  "exam.seeResult": "Посмотреть результат",
  "exam.expiredBody": "{title}: время вышло до того, как тест был сдан, поэтому проверить его уже нельзя.",
  "exam.expiredStartBelow": "Чтобы начать новый тест, выберите предмет и темы ниже.",

  // Test builder: what each difficulty can draw
  "builder.presetReady": "Готово: {available} из {asked}",
  "builder.customReady": "Вопросов в этих темах: {available}",
  "builder.noneEasy": "Лёгких вопросов пока нет",
  "builder.noneMedium": "Вопросов средней сложности пока нет",
  "builder.noneHard": "Сложных вопросов пока нет",
  "builder.levelMoved": "{none}, поэтому теперь выбран уровень «{difficulty}».",
  // Test flow
  "count.questions": "{n} вопрос|{n} вопроса|{n} вопросов",
  "count.minutes": "{n} минута|{n} минуты|{n} минут",
  "count.topics": "{n} тема|{n} темы|{n} тем",
  "count.marks": "{n} балл|{n} балла|{n} баллов",
  "count.words": "{n} слово|{n} слова|{n} слов",
  "count.mistakes": "{n} ошибка|{n} ошибки|{n} ошибок",

  "difficulty.easy": "Лёгкий",
  "difficulty.medium": "Средний",
  "difficulty.hard": "Сложный",
  "difficulty.custom": "Свой",

  "topic.algebra": "Алгебра",
  "topic.geometry": "Геометрия",
  "topic.functions": "Функции и графики",
  "topic.probability": "Вероятность и статистика",
  "topic.arithmetic": "Арифметика",
  "topic.coordinate-geometry": "Координатная геометрия",
  "topic.number-theory": "Теория чисел",
  "topic.sets-logic": "Множества и логика",
  "topic.grammar": "Грамматика",
  "topic.vocabulary": "Лексика",
  "topic.reading": "Работа с текстом",
  "topic.writing": "Письменная речь",
  "topic.spelling": "Орфография",
  "topic.punctuation": "Пунктуация",
  "topic.phonetics": "Фонетика",

  "test.errInvalid": "Эти настройки теста не приняты. Обновите страницу и попробуйте снова.",
  "test.errNotFound": "Этот тест не найден.",
  "test.errTooMany": "С этого подключения начато слишком много тестов. Подождите несколько минут и попробуйте снова.",
  "test.errNotYours": "Этот тест принадлежит другому аккаунту.",
  "test.errNotSubmitted": "Этот тест ещё не сдан.",
  "test.errTimeExpired":
    "Время на этот тест истекло, поэтому сдать его уже нельзя. Начните новый тест, чтобы попробовать снова.",
  "test.errStillMarking": "Этот тест ещё проверяется. Подождите немного и отправьте его ещё раз.",
  "test.errNoQuestions": "В банке пока нет вопросов по этому предмету, теме и уровню сложности.",

  "builder.title": "Создать пробный тест",
  "builder.loading": "Загружаем предметы...",
  "builder.lede":
    "Выберите, что хотите потренировать. Балл и ошибки с правильными ответами вы увидите в конце, как на настоящем экзамене.",
  "builder.bankEmpty": "В банке пока нет вопросов. Сначала добавьте их в {link}.",
  "builder.bankEmptyLink": "панели администратора",
  "builder.subject": "Предмет",
  "builder.topics": "Темы",
  "builder.noQuestions": "вопросов пока нет",
  "builder.topicCountAt": "{questions} ({difficulty})",
  "builder.topicNoneAt": "нет вопросов уровня «{difficulty}»",
  "builder.lastScore": "Последний результат: {n}",
  "builder.notTried": "Ещё не проходили",
  "builder.difficulty": "Сложность",
  "builder.difficultyHint":
    "Лёгкий, средний и сложный уровни сами задают количество вопросов и таймер. В среднем есть и лёгкие вопросы, а в сложном — вопросы всех трёх уровней. Выберите «Свой», чтобы задать всё самостоятельно.",
  "builder.mixMedium": "Средние и лёгкие вопросы",
  "builder.mixHard": "Сложные, средние и лёгкие вопросы",
  "builder.presetDetail": "{questions}, {minutes}",
  "builder.customDetail": "Длину теста и таймер выбираете вы",
  "builder.presetDetailPerPaper": "{questions}, {minutes} на каждый предмет",
  "builder.customPerPaper": "В полном тесте число вопросов и время указаны для каждого предмета.",
  "builder.countLabel": "Количество вопросов",
  "builder.minutesLabel": "Время на тест (минуты)",
  "builder.countRange": "От {min} до {max}",
  "builder.minutesRange": "От {min} до {max} минут",
  "builder.untimed": "Без таймера — решать столько, сколько нужно",
  "builder.ready": "{n} вопрос готов|{n} вопроса готовы|{n} вопросов готово",
  "builder.short": "— вы просили {requested}, но для такого выбора в банке есть только {available}",
  "builder.shortTime": ", поэтому времени будет меньше: {minutes}",
  "builder.noTopic": "Выберите хотя бы одну тему.",
  "builder.building": "Составляем тест...",
  "builder.start": "Начать пробный тест",
  "builder.summaryTitle": "Ваш тест",
  "builder.summaryNote": "Ответы и баллы скрыты до отправки, как на настоящем экзамене.",
  "builder.fullMock": "Полный тест",
  "builder.sector": "Сектор",
  "builder.sectorHint":
    "В полном тесте есть вопросы по математике, английскому и языку вашего сектора, в этом порядке, по всем темам. Выберите свой сектор.",
  "builder.sector.az": "Азербайджанский сектор",
  "builder.sector.ru": "Русский сектор",
  "builder.mockMissing":
    "Вопросов по предмету «{subject}» пока нет, поэтому сейчас в этом тесте только вопросы по другим предметам.",
  "builder.subjectEmpty": "Вопросов по предмету «{subject}» пока нет. Их добавляют, а пока выберите другой предмет.",
  "builder.customDifficulty": "Сложность вопросов",
  "builder.customDifficulty.mixed": "Смешанная",
  "builder.customDifficultyHint": "Смешанная: вопросы любой сложности",

  "exam.loading": "Загружаем тест...",
  "exam.title": "{subject}, {topic} — пробный тест",
  "exam.progress": "Вопрос {current} из {total}, отвечено: {answered}",
  "exam.untimed": "Без ограничения времени",
  "exam.remaining": "осталось",
  "exam.minutesLeft": "Осталась {n} минута|Осталось {n} минуты|Осталось {n} минут",
  "exam.short":
    "Под ваш выбор в банке есть только {questions}, поэтому тест короче, чем вы просили ({requested}).",
  "exam.shortStudent":
    "{n} вопрос этого теста больше не доступен, поэтому в нём {questions}.|{n} вопроса этого теста больше не доступны, поэтому в нём {questions}.|{n} вопросов этого теста больше не доступны, поэтому в нём {questions}.",
  "exam.palette": "Перейти к вопросу",
  "exam.dotAnswered": "Вопрос {n}, есть ответ",
  "exam.dotUnanswered": "Вопрос {n}, нет ответа",
  "exam.questionNumber": "Вопрос {n} из {total}.",
  "exam.diagram": "Рисунок к вопросу",
  "exam.imageRetry": "Загрузить рисунок ещё раз",
  "exam.imageRemoved": "Автор убрал этот рисунок.",
  "exam.options": "Варианты ответа",
  "exam.yourAnswer": "Ваш ответ",
  "exam.writtenPlaceholder":
    "Напишите ответ здесь. После отправки его прочитает и оценит ИИ.",
  "exam.shortPlaceholder": "Введите ответ",
  "exam.numberIsEnough": "Если в ответе число, достаточно написать только его.",
  "exam.timeUpFailed": "Время вышло, но тест не удалось отправить. {reason}",
  "exam.timeUpSafe": "Время вышло. Ваши ответы сохранены и будут отправлены, когда связь восстановится.",
  "exam.noRoom": "Не закрывайте эту вкладку и попробуйте ещё раз. В этом браузере нет места, чтобы сохранить ваши ответы.",
  "exam.newTest": "Начать новый тест",
  "exam.sending": "Отправляем...",
  "exam.retry": "Отправить ещё раз",
  "exam.previous": "Назад",
  "exam.next": "Далее",
  "exam.marking": "Проверяем...",
  "exam.timeUpSending": "Время вышло. Ваш тест отправляется.",
  "exam.stillMarking": "Тест ещё проверяется... Ваши ответы останутся на этой странице, пока результат не будет сохранён.",
  "exam.finish": "Завершить и узнать результат",
  "exam.finishEarly": "Завершить тест",
  "exam.selectAll": "Выберите все верные ответы. Их может быть несколько.",
  "exam.passageOne": "Вопрос {n} относится к этому тексту",
  "exam.passageRange": "Вопросы {first}–{last} относятся к этому тексту",
  "exam.showText": "Показать текст",
  "exam.hideText": "Скрыть текст",
  "exam.finishTitle": "Завершить тест?",
  "exam.confirmUnanswered":
    "Без ответа остался {n} вопрос. Можно вернуться к нему или отправить тест как есть.|Без ответа осталось {n} вопроса. Можно вернуться к ним или отправить тест как есть.|Без ответа осталось {n} вопросов. Можно вернуться к ним или отправить тест как есть.",
  "exam.allAnswered":
    "Вы ответили на {n} вопрос. Отправить на проверку?|Вы ответили на все {n} вопроса. Отправить на проверку?|Вы ответили на все {n} вопросов. Отправить на проверку?",
  "exam.goToUnanswered": "К вопросу {n}",
  "exam.submitAnyway": "Всё равно отправить",
  "exam.submitNow": "Отправить тест",
  "exam.keepGoing": "Продолжить",
  "exam.pause": "Пауза",
  "exam.pausing": "Ставим на паузу...",
  "exam.paused": "на паузе",
  "exam.pausedTitle": "Тест на паузе",
  "exam.pausedBody": "Время остановлено, ваши ответы сохранены. Вопросы появятся снова, когда вы продолжите.",
  "exam.unpause": "Продолжить тест",
  "exam.unpausing": "Продолжаем...",
  "exam.pauseFailed": "Не удалось поставить тест на паузу, время продолжает идти. Попробуйте ещё раз через минуту.",
  "exam.resumeFailed": "Не удалось продолжить тест, время всё ещё остановлено. Попробуйте ещё раз через минуту.",
  "exam.resumeUnknown":
    "Не удалось проверить время. Возможно, оно уже идёт, поэтому сразу нажмите «Продолжить тест» ещё раз.",
  "exam.charCount": "{used} / {max} символ|{used} / {max} символа|{used} / {max} символов",
  // "до 21 символа", but "до 4 000 символов".
  "exam.answerCut":
    "Ваш ответ обрезан до {max} символа: это наибольшая длина ответа. То, что не поместилось, не добавлено.|Ваш ответ обрезан до {max} символов: это наибольшая длина ответа. То, что не поместилось, не добавлено.|Ваш ответ обрезан до {max} символов: это наибольшая длина ответа. То, что не поместилось, не добавлено.",

  "results.title": "Результаты",
  "results.backToHistory": "К истории тестов",
  "results.loading": "Загружаем результаты...",
  "results.stillSaving": "Результат ещё сохраняется...",
  "results.marksUnit": "балла|баллов|баллов",
  "results.completeSubject": "{subject}: тест завершён",
  "results.complete": "Тест завершён",
  "results.summary": "{questions} за {time}. На разбор: {mistakes}.",
  "results.durationMinutes": "{m} мин {s} с",
  "results.durationSeconds": "{s} с",
  "results.newBest": "Новый личный рекорд! Ваш прошлый лучший результат: {score}.",
  "results.firstTest": "Это первый тест, который идёт в ваш лучший результат. Теперь постарайтесь его превзойти.",
  "results.bestSoFar": "Ваш лучший результат пока: {score} ({difficulty}).",
  "results.matchedBest": "Вы повторили свой лучший результат: {score} ({difficulty}).",
  "results.late": "Сдан с опозданием",
  "results.lateNote": "Этот тест пришёл после того, как время вышло, поэтому он не учитывается в лучшем и среднем результате.",
  "results.byTopic": "Результаты по темам",
  "results.everyQuestion": "Все вопросы",
  "results.onlyMistakes": "Показывать только ошибки",
  "results.questionNumber": "Вопрос {n}",
  "results.notCounted": "Не учитывается",
  "results.marksOf": "Баллы: {score}/{n}",
  "results.notMarked": "Не проверен",
  "results.fullMarks": "Полный балл",
  "results.correct": "Верно",
  "results.partly": "Частично верно",
  "results.wrong": "Неверно",
  "results.leftBlank": "Нет ответа",
  "results.markerLookedFor": "Что ожидал проверяющий",
  "results.correctAnswer": "Верный ответ",
  "results.feedback": "Отзыв ИИ:",
  "results.feedbackNote": "Этот ответ проверил ИИ, и он может ошибаться. Если оценка кажется неверной, сообщите о проблеме.",
  "results.unmarkedNote":
    "Этот ответ сейчас не удалось проверить, поэтому он никак не влияет на ваш результат.",
  "results.unmarkedDayNote":
    "Ваш ответ сохранён, но ИИ уже исчерпал лимит проверки письменных ответов на сегодня. Этот ответ не проверен и никак не влияет на ваш результат.",
  "results.notScoredDayNote":
    "Ваши письменные ответы сохранены, но ИИ уже исчерпал лимит проверки письменных ответов на сегодня, поэтому у этого теста нет оценки.",
  "results.notScored": "Без оценки",
  "results.notScoredNote": "Ваши письменные ответы сейчас не удалось проверить, поэтому у этого теста нет оценки.",
  "results.notScoredKept": "Он остаётся в истории, но не учитывается в вашем лучшем результате и в прогрессе.",
  "results.why": "Почему:",
  "ai.hint": "Кнопка «Объяснить с помощью ИИ» отправляет задание и ваш ответ, без вашего имени, в сервис ИИ (Gemini от Google или ChatGPT от OpenAI).",
  "ai.explain": "Объяснить с помощью ИИ",
  "ai.explainAria": "Объяснить вопрос {n} с помощью ИИ",
  "ai.thinking": "Думаю...",
  "ai.you": "Вы спросили:",
  "ai.note": "Это написал ИИ, и он может ошибаться. Если объяснение не совпадает с указанным ответом, сообщите о проблеме.",
  "ai.forgotten": "У ИИ больше нет того, что было сказано раньше.",
  "ai.full": "По этому вопросу больше спросить нельзя. С остальным поможет учитель.",
  "ai.askLabel": "Осталось непонятно? Спросите об этом вопросе",
  "ai.askPlaceholder": "например: Почему мы делим на 2?",
  "ai.send": "Спросить",
  "ai.privacy": "То, что вы напишете, отправляется в сервис ИИ. Не указывайте имя и другие личные данные.",
  "ai.declined":
    "На это здесь ответить нельзя. Спросите о самом задании. Если вас что-то тревожит, поговорите со взрослым, которому доверяете.",
  "ai.busy": "Ответ на этот вопрос ещё пишется. Подождите немного и нажмите снова.",
  "ai.tooMany": "За последний час вы запросили много объяснений. Подождите немного и попробуйте снова.",
  "ai.unavailable": "Объяснение ИИ сейчас недоступно. Попробуйте позже.",
  "ai.limit": "ИИ сейчас исчерпал лимит использования. Попробуйте позже.",
  "ai.error": "Что-то пошло не так, пока ИИ писал ответ. Попробуйте ещё раз чуть позже.",
  "ai.dailyLimit": "Вы уже использовали объяснения ИИ на сегодня. Попробуйте завтра.",
  "results.noMistakes": "В этом тесте нет ошибок. Разбирать нечего.",
  "results.another": "Пройти ещё один тест",

  "history.loading": "Загружаем историю...",
  "history.empty": "Вы ещё не завершили ни одного теста.",
  "history.first": "Создать первый пробный тест",
  "history.lede":
    "Лучший результат выделен. Он учитывает сложность и длину теста, а не только процент.",
  "history.best": "Лучший тест",
  "history.all": "Все попытки",
  "history.climb": "Ваш подъём",
  "history.climbNote": "Каждая точка — это тест, самые ранние слева. Чем выше точка, тем лучше результат, а флаг отмечает ваш лучший тест.",
  "history.notCounted": "Тест с вопросом, который написал ученик, или тест, где меньше {n} вопросов, здесь отмечен точкой, но не считается для лучшего теста и на странице друзей.",
  "history.allSubjects": "Все предметы",
  "history.noneScored": "Здесь пока нет точек.",

  "common.saving": "Сохранение...",
  "common.back": "Назад",

  // Page not found
  "notFound.title": "Страница не найдена",
  "notFound.body":
    "По этому адресу ничего нет. Возможно, в ссылке опечатка или страница переехала.",
  "notFound.home": "На главную",
  "notFound.dashboard": "На главную",

  // Page titles
  "title.home": "Пробные тесты для 9 класса",
  "title.description": "Exampeak составляет пробные тесты для 9 класса из вопросов прошлых лет, проверяет их и показывает верный ответ на каждую ошибку.",
  "title.dashboard": "Главная",
  "title.signIn": "Вход",
  "title.register": "Создать аккаунт",
  "title.build": "Новый пробный тест",
  "title.exam": "Идёт тест",
  "title.results": "Результаты",
  "title.history": "История тестов",
  "title.friends": "Друзья",
  "title.profile": "Профиль и настройки",
  "title.admin": "Панель администратора",
  "title.notFound": "Страница не найдена",
  "title.privacy": "Конфиденциальность",
  "title.terms": "Условия использования",
  "title.resetPassword": "Сброс пароля",
  // Tests students make, and reporting a question (18 Nov 2026)
  "topic.student-made": "Вопросы учеников",
  "title.friendPage": "Друг",
  "title.makeTest": "Создать тест",
  "mytests.tabsLabel": "Друзья и тесты",
  "mytests.tabFriends": "Друзья",
  "mytests.tabMine": "Мои тесты",
  "mytests.tabCommunity": "Тесты для всех",
  "mytests.make": "Создать тест",
  "mytests.mineTitle": "Ваши тесты",
  "mytests.mineEmpty": "Вы ещё не создали ни одного теста. Напишите свои вопросы или выберите их из банка вопросов и поделитесь тестом с друзьями.",
  "mytests.communityTitle": "Тесты, открытые для всех",
  "mytests.communityHint": "Их создали ученики. Если вопрос кажется неверным, сообщите о нём на странице результатов, и администратор его проверит.",
  "mytests.communityEmpty": "Пока никто не опубликовал тест. Создайте свой и выберите «Все».",
  "mytests.more": "Показать ещё тесты",
  "mytests.loading": "Загружаем тесты...",
  "mytests.by": "автор: {name}",
  "mytests.visibilityFriends": "Только друзья",
  "mytests.visibilityPublic": "Все",
  "mytests.takenDown":
    "Администратор убрал этот тест из общего списка из-за ошибки. Вы можете исправить его и пользоваться им сами.",
  "mytests.untimed": "Без ограничения времени",
  "mytests.sit": "Пройти тест",
  "mytests.sitAria": "Пройти тест «{title}»",
  "mytests.starting": "Запускаем...",
  "mytests.edit": "Изменить",
  "mytests.editAria": "Изменить «{title}»",
  "mytests.delete": "Удалить",
  "mytests.deleteAria": "Удалить «{title}»",
  "mytests.deleteConfirm": "Удалить «{title}»? У тех, кто уже прошёл тест, результаты сохранятся.",
  "mytests.deletePictures": "Картинки из него пропадут у всех, кто его прошёл.",
  "mytests.deleteYes": "Да, удалить",
  "mytests.deleteNo": "Оставить",
  "mytests.seeTests": "Тесты: {name}",
  "mytests.unavailable": "Для тестов от учеников нужны настоящие аккаунты, а сервер ещё не подключён к базе данных.",
  "mytests.error.gone": "Этого теста больше нет, или он вам недоступен.",
  "mytests.error.noQuestions": "Вопросы этого теста больше не доступны.",
  "mytests.error.tooMany": "Можно хранить до 30 тестов. Удалите один, чтобы создать новый.",
  "mytests.error.tooManyPictures": "За последний час вы загрузили много картинок. Подождите немного и попробуйте снова.",
  "friendPage.back": "Назад к друзьям",
  "friendPage.testsTitle": "Тесты, которые создал(а) {name}",
  "friendPage.empty": "{name} пока не создал(а) ни одного теста.",
  "friendPage.notFriends": "Этот ученик не в списке ваших друзей.",
  "friendPage.loading": "Загрузка...",
  "maker.titleNew": "Создать тест",
  "maker.titleEdit": "Изменить тест",
  "maker.lede": "Напишите свои вопросы, выберите их из банка вопросов или и то, и другое. Тот, кто проходит тест, видит вопросы, но не ответы, пока не сдаст его.",
  "maker.detailsTitle": "О тесте",
  "maker.testTitle": "Название",
  "maker.subject": "Предмет",
  "maker.difficulty": "Сложность",
  "maker.timeLimit": "Ограничение времени",
  "maker.timed": "С ограничением",
  "maker.minutes": "Минут",
  "maker.whoTitle": "Кто может пройти",
  "maker.friendsOnly": "Мои друзья",
  "maker.friendsOnlyHint": "Его видят только ваши друзья, на вашей странице.",
  "maker.everyone": "Все",
  "maker.everyoneHint": "Появится в разделе «Тесты для всех». Любой, кто его пройдёт, может сообщить о неверном вопросе.",
  "maker.everyoneShows":
    "Рядом с этим тестом те, кто не у вас в друзьях, увидят только ваше имя пользователя, @{username}, без вашего имени и фото. Имя пользователя можно изменить в профиле.",
  "maker.questionsTitle": "Вопросы",
  "maker.questionsEmpty": "Вопросов пока нет. Напишите свой или добавьте из банка вопросов.",
  "maker.writeQuestion": "Написать вопрос",
  "maker.addFromBank": "Добавить из банка вопросов",
  "maker.questionN": "Вопрос {n}",
  "maker.fromBank": "Из банка вопросов",
  "maker.bankGone": "Этого вопроса больше нет в банке, он будет пропущен.",
  "maker.moveUp": "Выше",
  "maker.moveDown": "Ниже",
  "maker.remove": "Убрать",
  "maker.removeConfirm": "Убрать этот вопрос? Всё, что вы в нём написали, пропадёт.",
  "maker.removeConfirmPicture": "Картинка пропадёт у всех, кто прошёл этот тест.",
  "maker.type": "Тип ответа",
  "maker.typeChoice": "Один верный вариант",
  "maker.typeMulti": "Несколько верных вариантов",
  "maker.typeShort": "Краткий ответ",
  "maker.prompt": "Вопрос",
  "maker.promptHint": "Пишите математику обычным текстом, она будет показана как формула: (x+1)/(x−1), √(12+4√5), x².",
  "maker.preview": "Как это будет выглядеть",
  "maker.options": "Варианты",
  "maker.tickRight": "(отметьте верный)",
  "maker.tickAllRight": "(отметьте все верные)",
  "maker.optionN": "Вариант {letter}",
  "maker.addOption": "Добавить вариант",
  "maker.removeOption": "Убрать вариант {letter}",
  "maker.rightOption": "Верный",
  "maker.rightOptionAria": "Вариант {letter} верный",
  "maker.answer": "Верный ответ",
  "maker.answerHint": "Без единиц и знаков: 115, а не 115°. Равные формы, например 0,2 и 1/5, засчитываются обе.",
  "maker.explanation": "Объяснение (необязательно)",
  "maker.explanationHint": "Показывается вместе с ответом после теста.",
  "maker.picture": "Картинка (необязательно)",
  "maker.addPicture": "Добавить картинку",
  "maker.changePicture": "Заменить картинку",
  "maker.removePicture": "Убрать картинку",
  "maker.uploading": "Загружаем...",
  "maker.pictureAlt": "Картинка к вопросу {n}",
  "maker.pictureHint": "PNG, JPG или WebP, до 15 МБ.",
  "maker.leaveConfirm": "Уйти без сохранения? Изменения в этом тесте пропадут.",
  "maker.pictureNotImage": "Этот файл не картинка PNG, JPG или WebP. Выберите файл изображения.",
  "maker.pictureTooBig": "Картинка больше 15 МБ. Выберите поменьше.",
  "maker.save": "Сохранить тест",
  "maker.saving": "Сохраняем...",
  "maker.saved": "Сохранено.",
  "maker.changedElsewhere": "Этот тест изменили в другой вкладке или на другом устройстве после того, как вы открыли его здесь.",
  "maker.saveAnyway": "Всё равно сохранить эту версию",
  "maker.openNewer": "Открыть новую версию",
  "maker.back": "Назад к моим тестам",
  "maker.limitReached": "В тесте может быть не больше 30 вопросов.",
  "maker.bankTitle": "Банк вопросов",
  "maker.bankTopic": "Тема",
  "maker.bankAllTopics": "Все темы",
  "maker.bankSearch": "Поиск",
  "maker.bankSearchPlaceholder": "Слова из вопроса",
  "maker.bankHint": "Вы видите вопросы без ответов, так же как их увидит тот, кто проходит ваш тест.",
  "maker.bankEmpty": "Подходящих вопросов нет.",
  "maker.bankCut": "Показано {shown} из {total}. Чтобы найти остальные, выберите тему или воспользуйтесь поиском.",
  "maker.bankLoading": "Загружаем вопросы...",
  "maker.add": "Добавить",
  "maker.added": "Добавлен",
  "maker.close": "Закрыть",
  "maker.check.title": "Дайте тесту название.",
  "maker.check.none": "Добавьте хотя бы один вопрос.",
  "maker.check.prompt": "Вопрос {n}: напишите текст вопроса.",
  "maker.check.options": "Вопрос {n}: заполните хотя бы два варианта.",
  "maker.check.repeated": "Вопрос {n}: два варианта совпадают.",
  "maker.check.right": "Вопрос {n}: отметьте верный ответ.",
  "maker.check.answer": "Вопрос {n}: напишите верный ответ.",
  "maker.check.tooLong": "В этом тесте слишком много текста. Сократите вопросы или объяснения либо разделите его на два теста.",
  "maker.signedOut": "Войдите, чтобы создать тест и поделиться им с друзьями.",
  "maker.draftKept": "Вы вышли из аккаунта. Ваш тест сохранён в этой вкладке и вернётся, когда вы снова войдёте.",
  "report.button": "Сообщить о проблеме",
  "report.buttonAria": "Сообщить о проблеме в вопросе {n}",
  "report.title": "Что не так с этим вопросом?",
  "report.reason.wrong-answer": "Указанный верный ответ неправильный",
  "report.reason.no-correct-answer": "Ни один вариант не верен",
  "report.reason.impossible": "Его невозможно решить",
  "report.reason.unclear": "Он непонятен или с опечаткой",
  "report.reason.other": "Другое",
  "report.details": "Подробности (необязательно)",
  "report.send": "Отправить",
  "report.sending": "Отправляем...",
  "report.cancel": "Отмена",
  "report.sent": "Отправлено. Спасибо, администратор проверит.",
  "report.already": "Вы уже сообщили об этом вопросе.",
  "report.error.tooMany": "За последний час вы отправили много сообщений. Подождите немного и попробуйте снова."
};

const az: Dictionary = {
  "nav.home": "Ana səhifə",
  "nav.dashboard": "Ana səhifə",
  "nav.newTest": "Yeni test",
  "nav.history": "Tarixçə",
  "nav.profileSettings": "Profil və tənzimləmələr",
  "nav.profile": "Profil",
  "nav.signIn": "Daxil ol",
  "nav.signOut": "Çıxış",
  "nav.admin": "Admin paneli",
  "nav.menu": "Menyu",
  "footer.tagline": "Exampeak - 9-cu sinif üçün sınaq testləri",

  "main.greeting": "Yenidən xoş gəldiniz",
  "main.greetingNew": "Xoş gəldiniz",
  "main.greetingGuest": "Exampeak-ə xoş gəldiniz",
  "main.eyebrow": "9-cu sinif buraxılış imtahanlarına hazırlıq",
  "main.startPractice": "Sınaq testinə başla",
  "main.noAccountNeeded": "Hesab tələb olunmur",
  "main.subjectsTitle": "Birbaşa fənnə keçin",
  "main.lede":
    "Keçmiş illərin suallarından sınaq testi qurun, əvvəldən sona qədər həll edin və sonda balınızı və bütün səhvlərinizi düzgün cavabları ilə görün.",
  "main.createTest": "Sınaq testi yarat",
  "main.createTestBody":
    "Fənn və mövzuları seçin, çətinlik dərəcəsini seçin və ya öz uzunluğunuzu və taymerinizi təyin edin.",
  "main.history": "Test tarixçəsi",
  "main.historyBody": "İştirak etdiyiniz bütün testlər, ən yaxşı nəticəniz və səhvləriniz.",
  "main.friends": "Dostlar",
  "main.friendsBody": "E-poçt və ya istifadəçi adı ilə dost əlavə edin və nəticələri müqayisə edin.",
  "main.soon": "Tezliklə",
  "main.guestBanner":
    "Testləri qonaq kimi həll edirsiniz. Tarixçənizin hər cihazda saxlanması üçün hesab yaradın.",
  "main.testsTaken": "Həll edilmiş testlər",
  "main.bestScore": "Ən yaxşı nəticə",
  "main.noTests": "Hələ test yoxdur",
  "main.climb": "Sizin yüksəlişiniz",
  "main.lastTest": "Son test",
  "main.practiseNext": "Növbəti məşq",
  "main.seeHistory": "Bütün testlər",

  "subject.math": "Riyaziyyat",
  "subject.english": "İngilis dili",
  "subject.russian": "Rus dili",
  "subject.azerbaijani": "Azərbaycan dili",
  "subject.mock-az": "Tam sınaq (Azərbaycan bölməsi)",
  "subject.mock-ru": "Tam sınaq (rus bölməsi)",
  "subject.sectorOnly.ru": "Yalnız rus bölməsi üçün",
  "subject.sectorOnly.az": "Yalnız Azərbaycan bölməsi üçün",

  // Header and dashboard
  "nav.themeToDark": "Qaranlıq rejimə keç",
  "nav.themeToLight": "İşıqlı rejimə keç",
  "main.profileBody": "Adınız, şəkliniz, giriş üsulları, saytın dili və rejimi.",

  "landing.logIn": "Daxil ol",
  "landing.signUp": "Hesab yarat",
  "landing.label": "9-CU SİNİF İMTAHANLARINA HAZIRLIQ",
  "landing.titleLead": "Zirvənizə",
  "landing.titlePeak": "çatın.",
  "landing.intro":
    "Exampeak 9-cu sinif şagirdlərinə sınaq testləri və ətraflı nəticələrlə buraxılış imtahanlarına hazırlaşmağa kömək edir.",
  "landing.introMore":
    "Fənn və çətinlik səviyyəsinə görə məşq edin, zəif mövzuları tapın və inkişafınızı izləyin.",
  "landing.mockTests": "Sınaq testləri",
  "landing.mockTestsBody":
    "9-cu sinif imtahan formatında suallarla fənn, mövzu və çətinliyə görə məşq testləri yaradın.",
  "landing.dailyQuizzes": "Gündəlik viktorinalar",
  "landing.dailyQuizzesBody":
    "Hər gün yeni tapşırıqları yerinə yetirin: onlar getdikcə çətinləşir.",
  "landing.trackProgress": "İnkişafınız",
  "landing.stepBuild": "Keçmiş illərin suallarından test qurun",
  "landing.stepSit": "Əvvəldən sona qədər həll edin",
  "landing.stepSitBody":
    "Bütün suallara real imtahanda olduğu kimi bir oturuşda cavab verin. Nəticə və düzgün cavablar yalnız sonda görünür.",
  "landing.stepReview": "Hər səhvi düzgün cavabı ilə görün",
  "landing.trackProgressBody":
    "Nəyi yaxşılaşdıra biləcəyinizi görmək üçün ballarınıza, test tarixçənizə və səhvlərinizə baxın.",
  "landing.closing":
    "Məşq etmək, inkişafınızı ölçmək və 9-cu sinif buraxılış imtahanlarına inamla hazırlaşmaq üçün hər şey bir yerdə.",

  "settings.account": "Hesab",
  "settings.appearance": "Görünüş",
  "settings.theme": "Rejim",
  "settings.themeLight": "İşıqlı",
  "settings.themeDark": "Qaranlıq",
  "settings.language": "Dil",
  "settings.languageHint": "Saytın dilini dərhal dəyişir.",
  "settings.deviceHint": "Bu cihazda saxlanılır, ona görə hesab olmadan da işləyir.",
  "settings.signedOut": "Adınızı, şəklinizi və ya şifrənizi dəyişmək üçün daxil olun.",
  "settings.notConfigured":
    "Supabase qoşulmadığı üçün hesablar hələ aktiv deyil.",

  "profile.title": "Profil və tənzimləmələr",
  "profile.subtitle": "Hesabınız və saytın bu cihazda necə göründüyü.",
  "profile.loading": "Profiliniz yüklənir...",
  "profile.unavailable":
    "Server hələ verilənlər bazasına qoşulmadığı üçün adınız, şəkliniz və hesabınızla bağlı dəyişiklikləri indi yadda saxlamaq mümkün deyil.",
  "profile.retry": "Yenidən cəhd edin",
  "profile.memberSince": "Qeydiyyat tarixi:",
  "profile.cancel": "Ləğv et",

  "profile.photo": "Profil şəkli",
  "profile.photoHint": "İstənilən şəkil olar. Yükləmədən əvvəl kvadrat şəklində kəsilir və kiçildilir.",
  "profile.uploadPhoto": "Şəkil yüklə",
  "profile.changePhoto": "Şəkli dəyiş",
  "profile.removePhoto": "Şəkli sil",
  "profile.savePhoto": "Şəkli yadda saxla",
  "profile.preparing": "Hazırlanır...",
  "profile.removing": "Silinir...",
  "profile.previewHint": "Yeni şəkliniz belə görünəcək. İstifadə etmək üçün yadda saxlayın.",
  "profile.photoSaved": "Şəkil yeniləndi.",
  "profile.photoRemoved": "Şəkil silindi.",
  "profile.photoNotImage": "Bu fayl şəkil deyil. Zəhmət olmasa şəkil seçin.",
  "profile.photoTooLarge": "Bu fayl çox böyükdür. 15 MB-dan kiçik şəkil seçin.",
  "profile.photoUnreadable": "Bu şəkli açmaq mümkün olmadı. JPG və ya PNG sınayın.",

  "profile.details": "Məlumatlarınız",
  "profile.name": "Ad",
  "profile.email": "E-poçt",
  "profile.emailHint": "Yeni ünvana link göndəririk. E-poçtunuz yalnız onu açdıqdan sonra dəyişir.",
  "profile.nameSaved": "Ad yeniləndi.",

  "profile.signInMethods": "Giriş üsulları",
  "profile.methodsHint": "Hansı üsulla daxil olsanız da, hesabınız və tarixçəniz eyni qalır.",
  "profile.methodEmail": "E-poçt və şifrə",
  "profile.methodEmailOff": "E-poçt ünvanınızla da daxil olmaq üçün aşağıda şifrə təyin edin.",
  "profile.methodGoogleOff": "Bir toxunuşla daxil olmaq üçün Google-u qoşun.",
  "profile.connected": "Qoşulub",
  "profile.connectGoogle": "Google-u qoş",
  "profile.disconnectGoogle": "Ayır",
  "profile.openingGoogle": "Google açılır...",
  "profile.disconnectConfirm":
    "Google ayrılsın? Bundan sonra daxil olmaq üçün e-poçtunuz və şifrəniz lazım olacaq.",
  "profile.googleConnected": "Google qoşuldu. Növbəti dəfə onunla daxil ola bilərsiniz.",
  "profile.googleDisconnected": "Google ayrıldı.",

  "profile.password": "Şifrə",
  "profile.passwordHint": "Ən azı 8 simvol, ən azı bir hərf və bir rəqəm.",
  "profile.passwordGoogleOnly":
    "Siz Google ilə daxil olursunuz. Şifrə təyin etsəniz, e-poçt ünvanınızla da daxil ola bilərsiniz.",
  "profile.newPassword": "Yeni şifrə",
  "profile.confirmPassword": "Yeni şifrəni təsdiqləyin",
  "profile.savePassword": "Şifrəni yadda saxla",
  "profile.passwordSaved": "Şifrə yeniləndi.",
  "profile.passwordMismatch": "Şifrələr uyğun gəlmir.",

  "profile.deleteTitle": "Hesabın silinməsi",
  "profile.deleteBody":
    "Bu, profilinizi, şəklinizi, dost siyahınızı, həll etdiyiniz bütün testləri və hazırladığınız testləri həmişəlik silir. Hazırladığınız testləri artıq heç kim həll edə bilməyəcək; belə testi artıq həll etmiş şagirdlərin nəticəsi qalır. Bunu geri qaytarmaq olmur.",
  "profile.deleteStart": "Hesabımı sil",
  "profile.deleteConfirmLabel": "Təsdiqləmək üçün e-poçt ünvanınızı yazın",
  "profile.deleteConfirm": "Hesabımı həmişəlik sil",
  "profile.deleting": "Silinir...",
  "profile.deleteMismatch": "Bu, e-poçt ünvanınızla uyğun gəlmir.",
  "profile.deletedTitle": "Hesabınız silindi",
  "profile.deletedBody":
    "Profiliniz, şəkliniz və test tarixçəniz silindi. İstədiyiniz vaxt qonaq kimi test həll etməyə davam edə bilərsiniz.",
  "profile.backHome": "Ana səhifəyə qayıt",

  // Friends
  "friends.title": "Dostlar",
  "friends.subtitle":
    "Dostları e-poçt və ya istifadəçi adı ilə əlavə edin və test nəticələrinizi müqayisə edin.",
  "friends.signedOut": "Dost əlavə etmək və inkişafınızı müqayisə etmək üçün daxil olun.",
  "friends.unavailable":
    "Dostlar üçün real hesablar lazımdır, server isə hələ verilənlər bazasına qoşulmayıb.",
  "friends.loading": "Dostlarınız yüklənir...",
  "friends.retry": "Yenidən cəhd edin",

  "friends.addTitle": "Dost əlavə et",
  "friends.addLabel": "E-poçt və ya istifadəçi adı",
  "friends.addPlaceholder": "E-poçt və ya @istifadəçi_adı",
  "friends.addHint":
    "Onun artıq Exampeak hesabı olmalıdır. O, sorğunuzu görəcək və qəbul edə və ya rədd edə biləcək.",
  "friends.send": "Sorğu göndər",
  "friends.sending": "Göndərilir...",
  "friends.sent": "Sorğu göndərildi: {name}. Qəbul ediləndə dost olacaqsınız.",
  "friends.nowFriends": "Siz və {name} artıq dostsunuz: o, əvvəlcədən sizə sorğu göndərmişdi.",

  "friends.error.invalidLookup": "Boşluqsuz e-poçt ünvanı və ya istifadəçi adı daxil edin.",
  "friends.error.yourself": "Bu sizin öz hesabınızdır. Başqasını əlavə edin.",
  "friends.error.noAccount": "Bu e-poçt və ya istifadəçi adı ilə Exampeak hesabı yoxdur.",
  "friends.error.alreadyFriends": "Siz artıq dostsunuz.",
  "friends.error.alreadyRequested": "Siz artıq sorğu göndərmisiniz. Hələ cavab verilməyib.",
  "friends.error.blocked": "Bu hesaba sorğu göndərmək mümkün deyil.",
  "friends.error.gone": "Bu sorğu artıq yoxdur. Siyahı yeniləndi.",
  "friends.error.tooManyLookups": "Qısa müddətdə çox sayda adam axtardınız. Bir az gözləyin və yenidən cəhd edin.",
  "friends.error.friendGone": "Bu dostluq artıq bitib. Siyahı yeniləndi.",

  "friends.incomingTitle": "Sizə gələn sorğular",
  "friends.outgoingTitle": "Cavab gözləyənlər",
  "friends.accept": "Qəbul et",
  "friends.decline": "Rədd et",
  "friends.cancel": "Sorğunu ləğv et",
  "friends.acceptAria": "Qəbul et: {name}",
  "friends.declineAria": "Rədd et: {name}",
  "friends.cancelAria": "Sorğunu ləğv et: {name}",
  "friends.removeAria": "Sil: {name}",

  "friends.listTitle": "Dostlarınız",
  "friends.empty": "Hələ dostunuz yoxdur. Yuxarıda e-poçt və ya istifadəçi adı ilə kimisə əlavə edin.",
  "friends.since": "Dostluğun başlanğıcı:",
  "friends.remove": "Sil",
  "friends.removeConfirm": "{name} dostlarınızdan silinsin? Bir-birinizin nəticələrini görməyəcəksiniz.",
  "friends.removeYes": "Bəli, sil",
  "friends.removeNo": "Saxla",

  "friends.compareCaption": "Nəticələrinizin {name} ilə müqayisəsi",
  "friends.you": "Siz",
  "friends.testsTaken": "Həll edilmiş testlər",
  "friends.bestScore": "Ən yaxşı nəticə",
  "friends.average": "Orta nəticə",
  "friends.lastActive": "Son test",
  "friends.notCounted": "Şagirdin yazdığı sualı olan testlər bu rəqəmlərdə sayılmır.",

  // Profile and username
  "profile.nameEmpty": "Adınızı daxil edin.",
  "profile.nameTooShort": "Bu ad çox qısadır.",
  "profile.nameTooLong": "Bu ad çox uzundur.",
  "profile.nameReserved": "Bu ad Exampeak-i idarə edən birinin adı kimi görünə bilər. Başqasını seçin.",

  "profile.emailTitle": "E-poçt ünvanı",
  "profile.newEmail": "Yeni e-poçt ünvanı",
  "profile.changeEmail": "E-poçtu dəyiş",
  "profile.sendingEmail": "Göndərilir...",
  "profile.emailEmpty": "E-poçt ünvanınızı daxil edin.",
  "profile.emailInvalid": "Bu, e-poçt ünvanına oxşamır.",
  "profile.emailSame": "Bu, artıq sizin e-poçt ünvanınızdır.",
  "profile.emailPending":
    "{email} ünvanına təsdiq linki göndərdik. Məktubu açıb linkə basın. Ünvanınız yalnız bundan sonra dəyişəcək, ona görə o vaxta qədər {current} ünvanı ilə daxil olmağa davam edin.",
  "profile.emailPendingNote":
    "Təhlükəsizlik üçün cari ünvanınıza da link gələ bilər. Onu da açın.",
  "profile.emailPendingFix": "Səhv yazmısınız? Düzgün ünvanı aşağıda yazıb yenidən göndərin.",
  "profile.emailResend": "Linki yenidən göndər",
  "profile.emailResent": "Linki {email} ünvanına yenidən göndərdik.",
  "profile.emailChanged": "Yeni e-poçt ünvanınız: {email}.",
  "profile.emailGoogleOnly":
    "E-poçt ünvanınız Google hesabınızdan gəlir. Əvvəlcə aşağıda şifrə təyin edin, sonra ünvanı buradan dəyişə bilərsiniz.",

  "profile.passwordEmpty": "Şifrə daxil edin.",
  "profile.passwordTooShort": "Ən azı 8 simvol istifadə edin.",
  "profile.passwordNeedsMix": "Ən azı bir hərf və bir rəqəm daxil edin.",
  "profile.showPassword": "Göstər",
  "profile.hidePassword": "Gizlət",
  "profile.showPasswordAria": "Şifrəni göstər",
  "profile.hidePasswordAria": "Şifrəni gizlət",

  "profile.errEmailTaken": "Bu e-poçt ünvanı artıq başqa hesabda istifadə olunur.",
  "profile.errEmailInvalid": "Bu, düzgün e-poçt ünvanına oxşamır.",
  "profile.errEmailNotAllowed": "Bu ünvana hələlik məktub göndərmək olmur. Başqa ünvan sınayın.",
  "profile.errSamePassword": "Bu, artıq sizin şifrənizdir. Başqasını seçin.",
  "profile.errWeakPassword": "Bu şifrə çox zəifdir. Ən azı 8 simvol, bir hərf və bir rəqəm istifadə edin.",
  "profile.errReauth": "Təhlükəsizlik üçün hesabdan çıxıb yenidən daxil olun, sonra bir daha cəhd edin.",
  "profile.errRateLimit": "Çox cəhd edildi. Bir dəqiqə gözləyib yenidən cəhd edin.",
  "profile.errSignInAgain": "Girişiniz başa çatıb. Davam etmək üçün yenidən daxil olun.",
  "profile.errNetwork": "Serverə qoşulmaq mümkün olmadı. İnternet bağlantınızı yoxlayıb yenidən cəhd edin.",
  "profile.errGoogleTaken": "Bu Google hesabı artıq başqa Exampeak hesabına qoşulub.",
  "profile.errLinkingOff": "Google-u mövcud hesaba qoşmaq hələ aktiv deyil.",
  "profile.errOnlyWay": "Google bu hesaba girişin yeganə yoludur, ona görə ayırmaq olmaz.",
  "profile.errGoogleOff": "Google ilə giriş hələ aktiv deyil.",
  "profile.errLinkCancelled": "Google-un qoşulması ləğv edildi, heç nə dəyişmədi.",
  "profile.errLinkExpired": "Linkin müddəti bitib və ya o artıq istifadə olunub.",
  "profile.errNotConfigured": "Supabase qoşulmadığı üçün hesablar hələ aktiv deyil.",
  "profile.errPhotoSize": "Bu şəkil çox böyükdür. O, 2 MB-dan böyük olmamalıdır.",
  "profile.errPhotoType": "Yalnız JPG, PNG və ya WebP şəkillərindən istifadə etmək olar.",
  "profile.errPhotoEmpty": "Bu şəkil boşdur.",
  "profile.errPhotoMissing": "Yükləmək üçün şəkil seçin.",
  "profile.errGeneric": "Nəsə alınmadı. Bir azdan yenidən cəhd edin.",

  "profile.username": "İstifadəçi adı",
  "profile.usernameRules":
    "3-dən 20-yə qədər simvol: a-z hərfləri, rəqəmlər, _ və nöqtə. Hərflə başlamalıdır. Dostlarınız sizi bu adla tapır.",
  "profile.usernameEmpty": "İstifadəçi adı daxil edin.",
  "profile.usernameTooShort": "Ən azı 3 simvol işlədin.",
  "profile.usernameTooLong": "Ən çoxu 20 simvol işlədin.",
  "profile.usernameBadChars": "Yalnız a-z hərfləri, rəqəmlər, _ və nöqtə işlətmək olar.",
  "profile.usernameBadStart": "Ad hərflə başlamalıdır.",
  "profile.usernameReserved": "Bu ad qorunur. Başqasını seçin.",
  "profile.usernameTaken": "Bu istifadəçi adı artıq tutulub.",
  "profile.usernameInvalid": "Bu istifadəçi adından istifadə etmək olmaz. 3–20 simvol: hərflər, rəqəmlər, _ və ya nöqtə.",
  "profile.usernameAvailable": "@{username} boşdur.",
  "profile.usernameChecking": "Yoxlanılır...",
  "profile.usernameYours": "Bu, sizin hazırkı istifadəçi adınızdır.",
  "profile.usernameCheckFailed": "Adın boş olub-olmadığını yoxlamaq mümkün olmadı. Yenə də yadda saxlaya bilərsiniz.",
  "profile.usernameCheckSignIn": "Adın boş olub-olmadığını yoxlamaq üçün yenidən daxil olun.",
  "profile.usernameSaved": "İstifadəçi adı yeniləndi.",
  "profile.detailsSaved": "Məlumatlar yeniləndi.",
  "profile.saveDetails": "Dəyişiklikləri yadda saxla",

  // Sign-in and sign-up
  "app.loading": "Exampeak yüklənir...",
  "auth.unchecked":
    "Girişinizi yoxlamaq alınmadı. Hesabdan çıxmamısınız və yarımçıq testiniz saxlanılıb. Bir az sonra yenidən cəhd edin.",
  "auth.loginTitle": "Yenidən xoş gəldiniz",
  "auth.loginSubtitle": "Tarixçənizə və ən yaxşı nəticənizə qayıtmaq üçün daxil olun.",
  "auth.newHere": "Burada yenisiniz?",
  "auth.createAccountLink": "Hesab yaradın",
  "auth.guestTest": "Qonaq kimi test həll edin",
  "auth.orEmailSignIn": "və ya e-poçtunuzla daxil olun",
  "auth.passwordPlaceholder": "Şifrəniz",
  "auth.enterPassword": "Şifrənizi daxil edin.",
  "auth.signingIn": "Daxil olunur...",
  "auth.checkEmailTitle": "E-poçtunuzu yoxlayın",
  "auth.checkEmailBody":
    "{email} ünvanı burada yenidirsə, ona təsdiq linki göndərdik. Hesabınızın yaradılmasını tamamlamaq üçün onu açın.",
  "auth.checkEmailNote":
    "Link 24 saat etibarlıdır: daha çox vaxt keçibsə, eyni e-poçtla yenidən qeydiyyatdan keçin.",
  "auth.checkEmailHaveAccount":
    "Bu ünvanla artıq hesabınız varsa, link gəlməyəcək. Daxil olun və ya yeni şifrə təyin edin.",
  "auth.setNewPassword": "Yeni şifrə təyin et",
  "auth.emailConfirmed": "E-poçt ünvanınız təsdiqləndi. Buradan daxil olun.",
  "auth.otherLinkNext": "Bu link işlədi. İndi o biri məktubdakı linki açın.",
  "auth.registerTitle": "Hesabınızı yaradın",
  "auth.registerSubtitle": "Testləriniz, tarixçəniz və ən yaxşı nəticəniz saxlanılır və istənilən cihazda açılır.",
  "auth.haveAccount": "Artıq hesabınız var?",
  "auth.signInToSeeTests": "Artıq hesabınız var? Testlərinizi görmək üçün daxil olun.",
  "auth.orEmailSignUp": "və ya e-poçtunuzla qeydiyyatdan keçin",
  "auth.namePlaceholder": "Adınız",
  "auth.newPasswordPlaceholder": "Ən azı 8 simvol",
  "auth.creatingAccount": "Hesab yaradılır...",
  "auth.createAccount": "Hesab yarat",
  "auth.strengthWeak": "Zəif",
  "auth.strengthFair": "Orta",
  "auth.strengthStrong": "Güclü",
  "auth.continueGoogle": "Google ilə davam edin",
  "auth.asideTitle": "Əsl imtahan formatında məşq edin, sonra nəyi düzəltməli olduğunuzu dəqiq öyrənin.",
  "auth.asidePoint1": "Keçmiş illərin real suallarından qurulan sınaq testləri",
  "auth.asidePoint2": "Dərhal yoxlanılır, hər səhvin düzgün cavabı ilə",
  "auth.asidePoint3": "Tarixçəniz və ən yaxşı nəticəniz hesabınızda saxlanılır",
  "auth.errWrongPassword": "E-poçt və şifrə uyğun gəlmir. Yoxlayıb yenidən cəhd edin.",
  "auth.errNotConfirmed": "Əvvəlcə e-poçt ünvanınızı təsdiq edin: link göndərdiyimiz məktubdadır.",
  "auth.errAccountExists": "Bu e-poçtla artıq hesab var. Daxil olmağa cəhd edin.",
  "auth.errUnavailable": "Serverə qoşulmaq mümkün olmadı. Bir az sonra yenidən cəhd edin.",
  "auth.errSetupFailed": "Hesabınızı indi yaratmaq mümkün olmadı. Bir az sonra yenidən cəhd edin.",
  "auth.errGoogleCancelled": "Google ilə giriş ləğv edildi. Yenidən cəhd edin və ya e-poçt və şifrənizlə daxil olun.",
  "auth.errSignInLinkExpired":
    "Linkin müddəti bitib və ya o artıq istifadə olunub. Daxil olun və ya yeni link almaq üçün yenidən qeydiyyatdan keçin.",
  "auth.errNotFinished": "Giriş başa çatmadı. Yenidən cəhd edin.",
  "auth.birthYear": "Doğum ili",
  "auth.birthYearHint": "Hesablar {year} ilində və ya daha əvvəl doğulmuş şagirdlər üçündür. Yalnız ili saxlayırıq.",
  "auth.errBirthYear": "Doğum ilinizi dörd rəqəmlə daxil edin.",
  "auth.checkYear": "Siz {year} ilində doğulmusunuz. Düzgündür?",
  "auth.checkYearYes": "Bəli",
  "auth.checkYearNo": "Xeyr, dəyiş",
  "claim.question": "Burada hesab olmadan {n} test həll edilib. Sizindir?",
  "claim.yes": "Bəli, əlavə et",
  "claim.no": "Xeyr",
  "age.title": "Hansı ildə doğulmusunuz?",
  "age.subtitle": "Exampeak hesabları {age} yaş və yuxarı şagirdlər üçündür. Doğum gününüzü deyil, yalnız ili saxlayırıq.",
  "age.notice":
    "Doğum iliniz {year} ilindən sonradırsa, ili yoxlamaq üçün sizə yenidən göstərəcəyik, sonra isə bu yeni hesabı siləcəyik. Daxil olmazdan əvvəl həll etdiyiniz testlər qalır.",
  "age.continue": "Davam et",
  "age.saving": "Yoxlanılır...",
  "age.errFailed": "Doğum ilinizi indi yadda saxlamaq mümkün olmadı. Bir az sonra yenidən cəhd edin.",
  "age.checkTitle": "Doğum iliniz {year} düzgündür?",
  "age.checkBody":
    "Exampeak hesabları {latest} ilində və ya daha əvvəl doğulmuş şagirdlər üçündür. {year} düzgündürsə, bu yeni hesab silinəcək və hesab olmadan məşq etməyə davam edə bilərsiniz. Daxil olmazdan əvvəl həll etdiyiniz testlər olduğu kimi qalır.",
  "age.change": "İli dəyiş",
  "age.confirmTooYoung": "Bəli, {year} düzgündür",
  "age.deleting": "Silinir...",
  "age.onHoldTitle": "Bu hesab dayandırılıb",
  "age.onHoldBody":
    "Bu hesabda artıq testlər, dostlar və ya şəkil var, ona görə də onu burada silmək olmaz. Exampeak-i idarə edən insanlar ona baxana qədər hesab bağlı qalır. Hesab olmadan məşq etməyə davam etmək üçün çıxış edin.",
  "age.tooYoungTitle": "Hesab olmadan məşq edin",
  "age.tooYoungBody":
    "Exampeak hesabları {year} ilində və ya daha əvvəl doğulmuş şagirdlər üçündür, ona görə də məlumatlarınızı saxlamadıq. Hesab olmadan da test qura, onu yaza və bütün səhvlərinizi görə bilərsiniz. Nəticələriniz adınızla deyil, bu brauzerdəki təsadüfi kodla serverimizdə saxlanılır.",

  // Privacy and terms
  "legal.privacy": "Məxfilik",
  "legal.terms": "İstifadə şərtləri",
  "legal.signUpNotice":
    "Hesab yaratmaqla {terms} qəbul edirsiniz. Nəyi saxladığımız və onu necə silə biləcəyiniz {privacy} yazılıb.",
  "legal.termsInline": "istifadə şərtlərini",
  "legal.privacyInline": "məxfilik səhifəsində",
  "legal.newTab": "(yeni tabda açılır)",

  // Forgotten password
  "auth.forgotPassword": "Şifrəni unutmusunuz?",
  "auth.resetTitle": "Şifrəni sıfırlayın",
  "auth.resetSubtitle": "Qeydiyyatdan keçdiyiniz e-poçtu daxil edin, yeni şifrə seçmək üçün sizə link göndərək.",
  "auth.resetSend": "Linki göndər",
  "auth.resetSending": "Göndərilir...",
  "auth.resetSent":
    "Bu e-poçtla hesab varsa, link yoldadır. Yeni şifrə seçmək üçün onu bu brauzerdə açın. Məktub bir az gecikə bilər, «Spam» qovluğunu da yoxlayın.",
  "auth.resetOtherBrowser":
    "Bu link yalnız onu istədiyiniz brauzerdə işləyir və onu yenidən istifadə etmək olmaz. Bu cihazda yeni şifrə seçmək üçün aşağıda yeni link istəyin və onu bu brauzerdə açın.",
  "auth.resetLinkExpired": "Linkin müddəti bitib və ya o artıq istifadə olunub. Yenisini burada istəyin.",
  "auth.rememberedIt": "Yadınıza düşdü?",
  "auth.newPasswordTitle": "Yeni şifrə seçin",
  "auth.newPasswordSubtitle": "Bundan sonra bu şifrə ilə daxil olacaqsınız.",
  "auth.newPasswordSaved": "Şifrəniz dəyişdirildi və siz hesabınıza daxil oldunuz.",
  "auth.goToDashboard": "Ana səhifəyə keçin",

  // A test in progress
  "exam.leaveConfirm":
    "Testdən çıxırsınız? Cavablarınız saxlanılır, ona ana səhifədən və ya test yaratma səhifəsindən qayıda bilərsiniz.",
  "exam.leaveConfirmTimed":
    "Testdən çıxırsınız? Cavablarınız saxlanılır, ona ana səhifədən və ya test yaratma səhifəsindən qayıda bilərsiniz. Siz yoxkən taymer işləməyə davam edir.",
  "exam.leaveConfirmGuest":
    "Testdən çıxırsınız? Cavablarınız saxlanılır, ona test yaratma səhifəsindən qayıda bilərsiniz.",
  "exam.leaveConfirmGuestTimed":
    "Testdən çıxırsınız? Cavablarınız saxlanılır, ona test yaratma səhifəsindən qayıda bilərsiniz. Siz yoxkən taymer işləməyə davam edir.",
  "exam.leaveConfirmEnded":
    "Testdən çıxırsınız? Hesabınıza giriş bitib, ona görə əvvəlcə yenidən daxil olmasanız, cavablarınız itəcək.",
  "exam.signOutConfirm":
    "Yarımçıq testiniz var. Hesabdan çıxsanız, test və cavablarınız bu brauzerdən silinəcək. Yenə də çıxılsın?",
  "exam.signInEnded":
    "Hesabınıza giriş bitib. Cavablarınız hələ bu səhifədədir. Testi təhvil vermək üçün yenidən daxil olun.",
  "exam.resumeTitle": "Yarımçıq testiniz var",
  "exam.resumeBody": "{title}: {n} sualdan {answered} cavablandırılıb. Yeni test başlasanız, o, bu testi əvəz edə bilər.",
  "exam.resume": "Testə davam et",
  "exam.resumeDeleted": "Yarımçıq test 30 gündən sonra silinir.",
  "exam.gone": "Bu test artıq mövcud deyil, ona görə onu təhvil vermək olmaz. O, bu brauzerdən də silindi.",
  "exam.expiredTitle": "Bu testin vaxtı bitdi",
  "exam.expiredSent": "{title}: cavablarınız təhvil verildi.",
  "exam.seeResult": "Nəticəyə bax",
  "exam.expiredBody": "{title}: vaxt bitənə qədər test təhvil verilmədi, ona görə onu artıq yoxlamaq olmaz.",
  "exam.expiredStartBelow": "Yeni test başlamaq üçün aşağıda fənni və mövzuları seçin.",

  // Test builder: what each difficulty can draw
  "builder.presetReady": "Hazırdır: {asked} sualdan {available}",
  "builder.customReady": "Bu mövzulardakı suallar: {available}",
  "builder.noneEasy": "Hələ asan sual yoxdur",
  "builder.noneMedium": "Hələ orta çətinlikdə sual yoxdur",
  "builder.noneHard": "Hələ çətin sual yoxdur",
  "builder.levelMoved": "{none}, ona görə indi seçilən səviyyə: {difficulty}.",
  // Test flow
  "count.questions": "{n} sual",
  "count.minutes": "{n} dəqiqə",
  "count.topics": "{n} mövzu",
  "count.marks": "{n} bal",
  "count.words": "{n} söz",
  "count.mistakes": "{n} səhv",

  "difficulty.easy": "Asan",
  "difficulty.medium": "Orta",
  "difficulty.hard": "Çətin",
  "difficulty.custom": "Fərdi",

  "topic.algebra": "Cəbr",
  "topic.geometry": "Həndəsə",
  "topic.functions": "Funksiyalar və qrafiklər",
  "topic.probability": "Ehtimal və statistika",
  "topic.arithmetic": "Hesab",
  "topic.coordinate-geometry": "Koordinat həndəsəsi",
  "topic.number-theory": "Ədədlər nəzəriyyəsi",
  "topic.sets-logic": "Çoxluqlar və məntiq",
  "topic.grammar": "Qrammatika",
  "topic.vocabulary": "Leksika",
  "topic.reading": "Oxu və anlama",
  "topic.writing": "Yazı",
  "topic.spelling": "Orfoqrafiya",
  "topic.punctuation": "Durğu işarələri",
  "topic.phonetics": "Fonetika",

  "test.errInvalid": "Bu test parametrləri qəbul olunmadı. Səhifəni yeniləyib yenidən cəhd edin.",
  "test.errNotFound": "Bu test tapılmadı.",
  "test.errTooMany": "Bu bağlantıdan çox sayda test başladılıb. Bir neçə dəqiqə gözləyin və yenidən cəhd edin.",
  "test.errNotYours": "Bu test başqa hesaba aiddir.",
  "test.errNotSubmitted": "Bu test hələ təhvil verilməyib.",
  "test.errTimeExpired":
    "Bu testin vaxtı bitib, ona görə onu artıq təhvil vermək olmaz. Yenidən cəhd etmək üçün yeni test başladın.",
  "test.errStillMarking": "Bu test hələ yoxlanılır. Bir az gözləyin, sonra yenidən göndərin.",
  "test.errNoQuestions": "Bankda bu fənn, mövzu və çətinlik üzrə hələ sual yoxdur.",

  "builder.title": "Sınaq testi yarat",
  "builder.loading": "Fənlər yüklənir...",
  "builder.lede":
    "Nəyi məşq etmək istədiyinizi seçin. Balınız və səhvləriniz düzgün cavabları ilə, əsl imtahanda olduğu kimi, sonda göstərilir.",
  "builder.bankEmpty": "Bankda hələ sual yoxdur. Əvvəlcə {link} sual əlavə edin.",
  "builder.bankEmptyLink": "admin panelindən",
  "builder.subject": "Fənn",
  "builder.topics": "Mövzular",
  "builder.noQuestions": "hələ sual yoxdur",
  "builder.topicCountAt": "{questions} ({difficulty})",
  "builder.topicNoneAt": "«{difficulty}» səviyyəsində sual yoxdur",
  "builder.lastScore": "Son nəticə: {n}",
  "builder.notTried": "Hələ cəhd edilməyib",
  "builder.difficulty": "Çətinlik",
  "builder.difficultyHint":
    "Asan, orta və çətin səviyyələr sualların sayını və taymeri sizin yerinizə təyin edir. Orta səviyyədə asan suallar da, çətin səviyyədə isə hər üç səviyyənin sualları var. Hər şeyi özünüz seçmək üçün «Fərdi» seçin.",
  "builder.mixMedium": "Orta və asan suallar",
  "builder.mixHard": "Çətin, orta və asan suallar",
  "builder.presetDetail": "{questions}, {minutes}",
  "builder.customDetail": "Uzunluğu və taymeri özünüz seçin",
  "builder.presetDetailPerPaper": "Hər fənn üçün {questions}, {minutes}",
  "builder.customPerPaper": "Tam sınaqda sualların sayı və vaxt hər fənn üçündür.",
  "builder.countLabel": "Sualların sayı",
  "builder.minutesLabel": "Vaxt limiti (dəqiqə)",
  "builder.countRange": "Ən azı {min}, ən çoxu {max}",
  "builder.minutesRange": "Ən azı {min}, ən çoxu {max} dəqiqə",
  "builder.untimed": "Taymersiz — nə qədər lazımdırsa, o qədər",
  "builder.ready": "{n} sual hazırdır",
  "builder.short": "— siz {requested} istədiniz, amma bu seçim üçün bankda cəmi {available} sual var",
  "builder.shortTime": ", ona görə vaxt {minutes} olacaq",
  "builder.noTopic": "Ən azı bir mövzu seçin.",
  "builder.building": "Test hazırlanır...",
  "builder.start": "Sınaq testinə başla",
  "builder.summaryTitle": "Testiniz",
  "builder.summaryNote": "Cavablar və ballar təhvil verənə qədər gizli qalır, əsl imtahan günündəki kimi.",
  "builder.fullMock": "Tam sınaq",
  "builder.sector": "Bölmə",
  "builder.sectorHint":
    "Tam sınaqda riyaziyyat, ingilis dili və bölmənizin dilindən, bu ardıcıllıqla, bütün mövzulardan suallar var. Bölmənizi seçin.",
  "builder.sector.az": "Azərbaycan bölməsi",
  "builder.sector.ru": "Rus bölməsi",
  "builder.mockMissing":
    "Hələlik «{subject}» üzrə sual yoxdur, ona görə bu sınaqda indilik yalnız digər fənlərdən suallar var.",
  "builder.subjectEmpty": "Hələlik «{subject}» üzrə sual yoxdur. Suallar əlavə olunur, indilik başqa fənn seçin.",
  "builder.customDifficulty": "Sualların çətinliyi",
  "builder.customDifficulty.mixed": "Qarışıq",
  "builder.customDifficultyHint": "Qarışıq: hər çətinlikdən suallar",

  "exam.loading": "Test yüklənir...",
  "exam.title": "{subject}, {topic} — sınaq testi",
  "exam.progress": "Sual {current} / {total}, cavablanıb: {answered}",
  "exam.untimed": "Vaxt məhdudiyyəti yoxdur",
  "exam.remaining": "qalıb",
  "exam.minutesLeft": "{n} dəqiqə qalıb",
  "exam.short":
    "Bankda seçiminizə uyğun cəmi {questions} tapıldı, ona görə bu test istədiyiniz {requested} sualdan qısadır.",
  "exam.shortStudent":
    "Bu testin {n} sualı artıq mövcud deyil, ona görə testdə {questions} var.",
  "exam.palette": "Suala keç",
  "exam.dotAnswered": "Sual {n}, cavablanıb",
  "exam.dotUnanswered": "Sual {n}, cavabsız",
  "exam.questionNumber": "Sual {n} / {total}.",
  "exam.diagram": "Sualın şəkli",
  "exam.imageRetry": "Şəkli yenidən yüklə",
  "exam.imageRemoved": "Müəllif bu şəkli silib.",
  "exam.options": "Cavab variantları",
  "exam.yourAnswer": "Cavabınız",
  "exam.writtenPlaceholder":
    "Cavabınızı bura yazın. Göndərdikdən sonra onu süni intellekt oxuyub qiymətləndirəcək.",
  "exam.shortPlaceholder": "Cavabınızı yazın",
  "exam.numberIsEnough": "Cavab ədəddirsə, təkcə ədədi yazmaq kifayətdir.",
  "exam.timeUpFailed": "Vaxt bitdi, amma testi göndərmək mümkün olmadı. {reason}",
  "exam.timeUpSafe": "Vaxt bitdi. Cavablarınız saxlanılıb və bağlantı bərpa olunanda göndəriləcək.",
  "exam.noRoom": "Bu vərəqi bağlamayın və yenidən cəhd edin. Bu brauzerdə cavablarınızı saxlamağa yer yoxdur.",
  "exam.newTest": "Yeni testə başla",
  "exam.sending": "Göndərilir...",
  "exam.retry": "Yenidən göndər",
  "exam.previous": "Əvvəlki",
  "exam.next": "Növbəti",
  "exam.marking": "Yoxlanılır...",
  "exam.timeUpSending": "Vaxt bitdi. Testiniz təhvil verilir.",
  "exam.stillMarking": "Testiniz hələ yoxlanılır... Nəticə yadda saxlanılana qədər cavablarınız bu səhifədə qalır.",
  "exam.finish": "Bitir və nəticəyə bax",
  "exam.finishEarly": "Testi bitir",
  "exam.selectAll": "Bütün doğru cavabları seçin. Bir neçə ola bilər.",
  "exam.passageOne": "Sual {n} bu mətnə aiddir",
  "exam.passageRange": "Suallar {first}–{last} bu mətnə aiddir",
  "exam.showText": "Mətni göstər",
  "exam.hideText": "Mətni gizlət",
  "exam.finishTitle": "Test bitirilsin?",
  "exam.confirmUnanswered": "{n} sual hələ cavabsızdır. Ona qayıda və ya testi olduğu kimi göndərə bilərsiniz.",
  "exam.allAnswered": "Bütün {n} suala cavab verdiniz. Yoxlanışa göndərilsin?",
  "exam.goToUnanswered": "{n} nömrəli suala keç",
  "exam.submitAnyway": "Yenə də göndər",
  "exam.submitNow": "Testi göndər",
  "exam.keepGoing": "Davam et",
  "exam.pause": "Fasilə",
  "exam.pausing": "Fasilə verilir...",
  "exam.paused": "fasilədə",
  "exam.pausedTitle": "Testə fasilə verilib",
  "exam.pausedBody": "Vaxt dayandırılıb, cavablarınız saxlanılır. Davam etdikdə suallar yenidən görünəcək.",
  "exam.unpause": "Testə davam et",
  "exam.unpausing": "Davam edilir...",
  "exam.pauseFailed": "Testə fasilə vermək alınmadı, vaxt hələ də gedir. Bir az sonra yenidən cəhd edin.",
  "exam.resumeFailed": "Testə davam etmək alınmadı, vaxt hələ də dayanıb. Bir az sonra yenidən cəhd edin.",
  "exam.resumeUnknown":
    "Vaxtı yoxlamaq alınmadı. O artıq gedə bilər, ona görə indi yenidən «Testə davam et» düyməsini basın.",
  "exam.charCount": "{used} / {max} simvol",
  "exam.answerCut":
    "Cavabınız {max} simvola qədər qısaldıldı: cavab bundan uzun ola bilməz. Sığmayan hissə əlavə olunmadı.",

  "results.title": "Nəticələr",
  "results.backToHistory": "Tarixçəyə qayıt",
  "results.loading": "Nəticələriniz yüklənir...",
  "results.stillSaving": "Nəticəniz hələ yadda saxlanılır...",
  "results.marksUnit": "bal",
  "results.completeSubject": "{subject}: test tamamlandı",
  "results.complete": "Test tamamlandı",
  "results.summary": "{questions}, {time}. Təhlil üçün: {mistakes}.",
  "results.durationMinutes": "{m} dəq {s} san",
  "results.durationSeconds": "{s} san",
  "results.newBest": "Yeni şəxsi rekord! Əvvəlki ən yaxşı nəticəniz: {score}.",
  "results.firstTest": "Bu, ən yaxşı nəticəniz üçün sayılan ilk testdir. İndi onu keçməyə çalışın.",
  "results.bestSoFar": "İndiyə qədər ən yaxşı nəticəniz: {score} ({difficulty}).",
  "results.matchedBest": "Ən yaxşı nəticənizi təkrarladınız: {score} ({difficulty}).",
  "results.late": "Gec təhvil verilib",
  "results.lateNote": "Bu test vaxt bitəndən sonra gəldi, ona görə ən yaxşı və orta nəticədə nəzərə alınmır.",
  "results.byTopic": "Mövzular üzrə nəticələr",
  "results.everyQuestion": "Bütün suallar",
  "results.onlyMistakes": "Yalnız səhvlərimi göstər",
  "results.questionNumber": "Sual {n}",
  "results.notCounted": "Hesaba alınmır",
  "results.marksOf": "Bal: {score}/{n}",
  "results.notMarked": "Yoxlanılmayıb",
  "results.fullMarks": "Tam bal",
  "results.correct": "Düzgün",
  "results.partly": "Qismən düzgün",
  "results.wrong": "Səhv",
  "results.leftBlank": "Cavab verilməyib",
  "results.markerLookedFor": "Qiymətləndiricinin gözlədiyi",
  "results.correctAnswer": "Düzgün cavab",
  "results.feedback": "Süni intellektin rəyi:",
  "results.feedbackNote": "Bu cavabı süni intellekt yoxlayıb və o, səhv edə bilər. Bal səhv görünürsə, problemi bildirin.",
  "results.unmarkedNote":
    "Bu cavabı hələlik yoxlamaq mümkün olmadı, ona görə nəticənizə heç bir təsiri yoxdur.",
  "results.unmarkedDayNote":
    "Cavabınız yadda saxlanılıb, amma süni intellekt bu gün üçün yazılı cavabları yoxlama limitinə çatıb. Bu cavab yoxlanılmayıb və nəticənizə heç bir təsiri yoxdur.",
  "results.notScoredDayNote":
    "Yazılı cavablarınız yadda saxlanılıb, amma süni intellekt bu gün üçün yazılı cavabları yoxlama limitinə çatıb, ona görə bu testin balı yoxdur.",
  "results.notScored": "Qiymətləndirilməyib",
  "results.notScoredNote": "Yazılı cavablarınızı hələlik yoxlamaq mümkün olmadı, ona görə bu testin balı yoxdur.",
  "results.notScoredKept": "Test tarixçənizdə qalır, amma ən yaxşı nəticənizə və irəliləyişinizə təsir etmir.",
  "results.why": "İzah:",
  "ai.hint": "«Süni intellektlə izah et» düyməsi sualı və cavabınızı, adınız olmadan, süni intellekt xidmətinə (Google-un Gemini və ya OpenAI-ın ChatGPT xidmətinə) göndərir.",
  "ai.explain": "Süni intellektlə izah et",
  "ai.explainAria": "{n} nömrəli sualı süni intellektlə izah et",
  "ai.thinking": "Düşünür...",
  "ai.you": "Sualınız:",
  "ai.note": "Bunu süni intellekt yazıb və o, səhv edə bilər. İzah göstərilən cavabla uyğun gəlmirsə, problemi bildirin.",
  "ai.forgotten": "Əvvəl yazılanlar artıq süni intellektdə yoxdur.",
  "ai.full": "Bu sual haqqında daha çox soruşmaq olmur. Qalanında müəlliminiz kömək edə bilər.",
  "ai.askLabel": "Hələ aydın deyil? Bu sual haqqında soruşun",
  "ai.askPlaceholder": "məsələn: Niyə 2-yə bölürük?",
  "ai.send": "Soruş",
  "ai.privacy": "Yazdıqlarınız süni intellekt xidmətinə göndərilir. Adınızı və ya şəxsi məlumat yazmayın.",
  "ai.declined":
    "Buna burada cavab vermək olmur. Sualın özü haqqında soruşun. Sizi narahat edən bir şey varsa, güvəndiyiniz bir böyüklə danışın.",
  "ai.busy": "Bu suala cavab hələ yazılır. Bir az gözləyin və yenidən basın.",
  "ai.tooMany": "Son bir saatda çoxlu izah istəmisiniz. Bir az gözləyin və yenidən cəhd edin.",
  "ai.unavailable": "Süni intellektin izahı hazırda əlçatan deyil. Sonra yenidən cəhd edin.",
  "ai.limit": "Süni intellekt hazırda istifadə limitinə çatıb. Sonra yenidən cəhd edin.",
  "ai.error": "Süni intellekt cavab yazarkən xəta baş verdi. Bir azdan yenidən cəhd edin.",
  "ai.dailyLimit": "Bugünkü süni intellekt izahlarınızı artıq istifadə etmisiniz. Sabah yenidən cəhd edin.",
  "results.noMistakes": "Bu testdə səhv yoxdur. Təhlil ediləcək heç nə yoxdur.",
  "results.another": "Başqa test həll et",

  "history.loading": "Tarixçəniz yüklənir...",
  "history.empty": "Hələ heç bir testi bitirməmisiniz.",
  "history.first": "İlk sınaq testinizi yaradın",
  "history.lede":
    "Ən yaxşı nəticəniz fərqləndirilib. O, yalnız faizi deyil, çətinliyi və testin uzunluğunu da nəzərə alır.",
  "history.best": "Ən yaxşı test",
  "history.all": "Bütün cəhdlər",
  "history.climb": "Sizin yüksəlişiniz",
  "history.climbNote": "Hər nöqtə bir testdir, ən köhnələri soldadır. Nöqtə nə qədər yüksəkdirsə, nəticə o qədər yaxşıdır, bayraq isə ən yaxşı testinizi göstərir.",
  "history.notCounted": "Şagirdin yazdığı sualı olan və ya {n} sualdan az olan test burada nöqtə kimi göstərilir, amma ən yaxşı test üçün və Dostlar səhifəsində sayılmır.",
  "history.allSubjects": "Bütün fənlər",
  "history.noneScored": "Burada hələ nöqtə yoxdur.",

  "common.saving": "Yadda saxlanılır...",
  "common.back": "Geri",

  // Page not found
  "notFound.title": "Səhifə tapılmadı",
  "notFound.body":
    "Bu ünvanda heç nə yoxdur. Linkdə hərf səhvi ola bilər, ya da səhifə başqa yerə köçüb.",
  "notFound.home": "Ana səhifəyə qayıt",
  "notFound.dashboard": "Ana səhifəyə qayıt",

  // Page titles
  "title.home": "9-cu sinif üçün sınaq testləri",
  "title.description": "Exampeak keçmiş illərin suallarından 9-cu sinif üçün sınaq testləri qurur, onları yoxlayır və hər səhvin düzgün cavabını göstərir.",
  "title.dashboard": "Ana səhifə",
  "title.signIn": "Daxil ol",
  "title.register": "Hesab yarat",
  "title.build": "Yeni sınaq testi",
  "title.exam": "Test gedir",
  "title.results": "Nəticələr",
  "title.history": "Test tarixçəsi",
  "title.friends": "Dostlar",
  "title.profile": "Profil və tənzimləmələr",
  "title.admin": "Admin paneli",
  "title.notFound": "Səhifə tapılmadı",
  "title.privacy": "Məxfilik",
  "title.terms": "İstifadə şərtləri",
  "title.resetPassword": "Şifrəni sıfırlayın",
  // Tests students make, and reporting a question (18 Nov 2026)
  "topic.student-made": "Şagirdlərin öz sualları",
  "title.friendPage": "Dost",
  "title.makeTest": "Test hazırla",
  "mytests.tabsLabel": "Dostlar və testlər",
  "mytests.tabFriends": "Dostlar",
  "mytests.tabMine": "Mənim testlərim",
  "mytests.tabCommunity": "Hamı üçün testlər",
  "mytests.make": "Test hazırla",
  "mytests.mineTitle": "Hazırladığınız testlər",
  "mytests.mineEmpty": "Hələ test hazırlamamısınız. Öz suallarınızı yazın və ya sual bankından seçin, sonra testi dostlarınızla paylaşın.",
  "mytests.communityTitle": "Hamı üçün dərc olunmuş testlər",
  "mytests.communityHint": "Bunları şagirdlər hazırlayıb. Sual səhv görünürsə, nəticələr səhifəsində bildirin, admin yoxlayacaq.",
  "mytests.communityEmpty": "Hələ heç kim test dərc etməyib. Bir test hazırlayın və «Hamı» seçin.",
  "mytests.more": "Daha çox test göstər",
  "mytests.loading": "Testlər yüklənir...",
  "mytests.by": "müəllif: {name}",
  "mytests.visibilityFriends": "Yalnız dostlar",
  "mytests.visibilityPublic": "Hamı",
  "mytests.takenDown":
    "Admin bu testi səhvə görə ümumi siyahıdan çıxarıb. Onu düzəldib özünüz istifadə edə bilərsiniz.",
  "mytests.untimed": "Vaxt məhdudiyyəti yoxdur",
  "mytests.sit": "Testi keç",
  "mytests.sitAria": "«{title}» testini keç",
  "mytests.starting": "Başlayır...",
  "mytests.edit": "Redaktə et",
  "mytests.editAria": "«{title}» testini redaktə et",
  "mytests.delete": "Sil",
  "mytests.deleteAria": "«{title}» testini sil",
  "mytests.deleteConfirm": "«{title}» silinsin? Testi artıq keçənlərin nəticələri qalacaq.",
  "mytests.deletePictures": "Testdəki şəkillər onu keçən hər kəsdə yoxa çıxacaq.",
  "mytests.deleteYes": "Bəli, sil",
  "mytests.deleteNo": "Saxla",
  "mytests.seeTests": "{name}: testlər",
  "mytests.unavailable": "Şagird testləri üçün real hesablar lazımdır, server isə hələ verilənlər bazasına qoşulmayıb.",
  "mytests.error.gone": "Bu test artıq yoxdur və ya sizinlə paylaşılmayıb.",
  "mytests.error.noQuestions": "Bu testin heç bir sualı artıq mövcud deyil.",
  "mytests.error.tooMany": "Ən çox 30 test saxlaya bilərsiniz. Yenisini hazırlamaq üçün birini silin.",
  "mytests.error.tooManyPictures": "Son bir saatda çoxlu şəkil əlavə etmisiniz. Bir az gözləyin və yenidən cəhd edin.",
  "friendPage.back": "Dostlara qayıt",
  "friendPage.testsTitle": "{name} tərəfindən hazırlanmış testlər",
  "friendPage.empty": "{name} hələ test hazırlamayıb.",
  "friendPage.notFriends": "Bu şagird dostlarınız arasında deyil.",
  "friendPage.loading": "Yüklənir...",
  "maker.titleNew": "Test hazırla",
  "maker.titleEdit": "Testi redaktə et",
  "maker.lede": "Öz suallarınızı yazın, sual bankından seçin və ya hər ikisini edin. Testi keçən şəxs təhvil verənə qədər sualları görür, cavabları isə görmür.",
  "maker.detailsTitle": "Test haqqında",
  "maker.testTitle": "Ad",
  "maker.subject": "Fənn",
  "maker.difficulty": "Çətinlik",
  "maker.timeLimit": "Vaxt həddi",
  "maker.timed": "Vaxtlı",
  "maker.minutes": "Dəqiqə",
  "maker.whoTitle": "Kim keçə bilər",
  "maker.friendsOnly": "Dostlarım",
  "maker.friendsOnlyHint": "Onu yalnız dostlarınız, sizin səhifənizdə görür.",
  "maker.everyone": "Hamı",
  "maker.everyoneHint": "«Hamı üçün testlər» bölməsində görünəcək. Testi keçən hər kəs səhv sualı bildirə bilər.",
  "maker.everyoneShows":
    "Bu testin yanında dostunuz olmayan şagirdlər yalnız istifadəçi adınızı, @{username}, görəcək, adınızı və şəklinizi yox. İstifadəçi adınızı profilinizdə dəyişə bilərsiniz.",
  "maker.questionsTitle": "Suallar",
  "maker.questionsEmpty": "Hələ sual yoxdur. Bir sual yazın və ya sual bankından əlavə edin.",
  "maker.writeQuestion": "Sual yaz",
  "maker.addFromBank": "Sual bankından əlavə et",
  "maker.questionN": "Sual {n}",
  "maker.fromBank": "Sual bankından",
  "maker.bankGone": "Bu sual artıq bankda yoxdur və buraxılacaq.",
  "maker.moveUp": "Yuxarı",
  "maker.moveDown": "Aşağı",
  "maker.remove": "Sil",
  "maker.removeConfirm": "Bu sual silinsin? Onda yazdıqlarınız itəcək.",
  "maker.removeConfirmPicture": "Onun şəkli testi keçən hər kəsdə yoxa çıxacaq.",
  "maker.type": "Cavab növü",
  "maker.typeChoice": "Bir düzgün variant",
  "maker.typeMulti": "Bir neçə düzgün variant",
  "maker.typeShort": "Qısa cavab",
  "maker.prompt": "Sual",
  "maker.promptHint": "Riyaziyyatı adi mətnlə yazın, düstur kimi göstəriləcək: (x+1)/(x−1), √(12+4√5), x².",
  "maker.preview": "Necə görünəcək",
  "maker.options": "Variantlar",
  "maker.tickRight": "(düzgün olanı qeyd edin)",
  "maker.tickAllRight": "(bütün düzgün olanları qeyd edin)",
  "maker.optionN": "Variant {letter}",
  "maker.addOption": "Variant əlavə et",
  "maker.removeOption": "{letter} variantını sil",
  "maker.rightOption": "Düzgün",
  "maker.rightOptionAria": "{letter} variantı düzgündür",
  "maker.answer": "Düzgün cavab",
  "maker.answerHint": "Vahid və işarə olmadan yazın: 115 (115° deyil). 0,2 və 1/5 kimi bərabər formalar hər ikisi düzgün sayılır.",
  "maker.explanation": "İzah (istəyə görə)",
  "maker.explanationHint": "Testdən sonra cavabla birlikdə göstərilir.",
  "maker.picture": "Şəkil (istəyə görə)",
  "maker.addPicture": "Şəkil əlavə et",
  "maker.changePicture": "Şəkli dəyiş",
  "maker.removePicture": "Şəkli sil",
  "maker.uploading": "Yüklənir...",
  "maker.pictureAlt": "{n} nömrəli sualın şəkli",
  "maker.pictureHint": "PNG, JPG və ya WebP, 15 MB-a qədər.",
  "maker.leaveConfirm": "Yadda saxlamadan çıxılsın? Bu testdəki dəyişikliklər itəcək.",
  "maker.pictureNotImage": "Bu fayl PNG, JPG və ya WebP şəkli deyil. Şəkil faylı seçin.",
  "maker.pictureTooBig": "Şəkil 15 MB-dan böyükdür. Daha kiçik şəkil seçin.",
  "maker.save": "Testi yadda saxla",
  "maker.saving": "Yadda saxlanılır...",
  "maker.saved": "Yadda saxlanıldı.",
  "maker.changedElsewhere": "Siz bu testi burada açandan sonra o, başqa vərəqdə və ya başqa cihazda dəyişdirilib.",
  "maker.saveAnyway": "Yenə də bu versiyanı saxla",
  "maker.openNewer": "Yeni versiyanı aç",
  "maker.back": "Testlərimə qayıt",
  "maker.limitReached": "Testdə ən çox 30 sual ola bilər.",
  "maker.bankTitle": "Sual bankı",
  "maker.bankTopic": "Mövzu",
  "maker.bankAllTopics": "Bütün mövzular",
  "maker.bankSearch": "Axtarış",
  "maker.bankSearchPlaceholder": "Sualdakı sözlər",
  "maker.bankHint": "Sualları cavabsız görürsünüz, testinizi keçən şəxs kimi.",
  "maker.bankEmpty": "Uyğun sual yoxdur.",
  "maker.bankCut": "{total} sualdan {shown} göstərilir. Qalanlarını tapmaq üçün mövzu seçin və ya axtarın.",
  "maker.bankLoading": "Suallar yüklənir...",
  "maker.add": "Əlavə et",
  "maker.added": "Əlavə edildi",
  "maker.close": "Bağla",
  "maker.check.title": "Testə ad verin.",
  "maker.check.none": "Ən azı bir sual əlavə edin.",
  "maker.check.prompt": "Sual {n}: sualın mətnini yazın.",
  "maker.check.options": "Sual {n}: ən azı iki variant doldurun.",
  "maker.check.repeated": "Sual {n}: iki variant eynidir.",
  "maker.check.right": "Sual {n}: düzgün cavabı qeyd edin.",
  "maker.check.answer": "Sual {n}: düzgün cavabı yazın.",
  "maker.check.tooLong": "Bu testdə mətn çox uzundur. Bəzi sualları və ya izahları qısaldın, yaxud onu iki testə bölün.",
  "maker.signedOut": "Test hazırlamaq və dostlarınızla paylaşmaq üçün daxil olun.",
  "maker.draftKept": "Hesabdan çıxmısınız. Testiniz bu vərəqdə saxlanılıb və yenidən daxil olanda qayıdacaq.",
  "report.button": "Problemi bildir",
  "report.buttonAria": "{n} nömrəli sualda problemi bildir",
  "report.title": "Bu sualda nə səhvdir?",
  "report.reason.wrong-answer": "Göstərilən düzgün cavab səhvdir",
  "report.reason.no-correct-answer": "Heç bir variant düzgün deyil",
  "report.reason.impossible": "Onu həll etmək mümkün deyil",
  "report.reason.unclear": "Aydın deyil və ya yazı səhvi var",
  "report.reason.other": "Başqa",
  "report.details": "Ətraflı (istəyə görə)",
  "report.send": "Göndər",
  "report.sending": "Göndərilir...",
  "report.cancel": "Ləğv et",
  "report.sent": "Bildirildi. Təşəkkür edirik, admin yoxlayacaq.",
  "report.already": "Bu sualı artıq bildirmisiniz.",
  "report.error.tooMany": "Son bir saatda çoxlu bildiriş göndərmisiniz. Bir az gözləyin və yenidən cəhd edin."
};

const dictionaries: Record<Language, Dictionary> = { en, ru, az };

/** Written out by hand: Chrome ships without Azerbaijani date formats. */
const AZ_MONTHS = [
  "yanvar",
  "fevral",
  "mart",
  "aprel",
  "may",
  "iyun",
  "iyul",
  "avqust",
  "sentyabr",
  "oktyabr",
  "noyabr",
  "dekabr"
];

/**
 * A day in the site language: "September 23, 2026", "23 сентября 2026 г.",
 * "23 sentyabr 2026".
 *
 * The browser's own formatting is used where it can be trusted. Chrome has no
 * Azerbaijani date data and prints "2026 M09 23", so that one is built here.
 */
export function formatDay(iso: string, language: Language): string {
  const date = new Date(iso);
  if (language === "az") return `${date.getDate()} ${AZ_MONTHS[date.getMonth()]} ${date.getFullYear()}`;
  return date.toLocaleDateString(language, { day: "numeric", month: "long", year: "numeric" });
}

/** Puts values into a sentence's {placeholders}: the dictionaries have no formatting of their own. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    values[name] === undefined ? whole : String(values[name])
  );
}

/**
 * A percentage, given out of 100, in the site language: "26.7%", "26,7 %",
 * "26,7%". It was "26.7%" in every language.
 *
 * Chrome has no Azerbaijani number data either and gives the English form,
 * so that one is built here: a decimal comma, with the sign straight after
 * the number.
 */
export function formatPercent(value: number, language: Language): string {
  if (language === "az") return `${new Intl.NumberFormat("ru", { maximumFractionDigits: 1 }).format(value)}%`;
  return new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 }).format(value / 100);
}

/**
 * A day and a time in the site language, for a list of past tests: "Oct 4,
 * 02:05 PM", "4 окт., 14:05", "4 oktyabr, 14:05". Azerbaijani is built here
 * for the same reason as in formatDay.
 */
export function formatDayTime(iso: string, language: Language): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  if (language === "az") {
    const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    return `${date.getDate()} ${AZ_MONTHS[date.getMonth()]}, ${time}`;
  }

  return date.toLocaleString(language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/**
 * Which of a string's "|"-separated forms goes with a number.
 *
 * Written out rather than asked of Intl.PluralRules, because the browser's
 * Azerbaijani data is as unreliable as its dates. Russian takes "1 вопрос",
 * "2 вопроса", "5 вопросов", and 11-14 always the last; Azerbaijani has the one
 * form, because a noun after a number does not change there.
 */
function pluralIndex(language: Language, count: number): number {
  const whole = Math.abs(Math.trunc(count));

  if (language === "ru") {
    const lastDigit = whole % 10;
    const lastTwo = whole % 100;
    if (lastDigit === 1 && lastTwo !== 11) return 0;
    if (lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 12 || lastTwo > 14)) return 1;
    return 2;
  }

  if (language === "en") return whole === 1 ? 0 : 1;
  return 0;
}

/**
 * Whether a key built at run time exists, such as a topic's "topic.<id>".
 *
 * A topic an admin types in has no translation, and is shown by the name the
 * API gives it instead.
 */
export function isTranslationKey(key: string): key is TranslationKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

export function getStoredLanguage(): Language {
  const stored = safeLocalStorage.getItem(STORAGE_KEY);
  if (stored === "en" || stored === "ru" || stored === "az") return stored;

  // Fall back to the browser's language when it is one we speak.
  const browser = window.navigator.language.slice(0, 2).toLowerCase();
  if (browser === "ru" || browser === "az") return browser;
  return "en";
}

interface LanguageContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: TranslationKey) => string;
  /**
   * A counted phrase: picks the plural form for `count`, puts it in for {n},
   * and fills any other {placeholders} from `values`.
   */
  tn: (key: TranslationKey, count: number, values?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

/** The language a pinned page has put on <html>, while it is on screen. */
let documentPin: Language | null = null;

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => getStoredLanguage());

  useEffect(() => {
    safeLocalStorage.setItem(STORAGE_KEY, language);
    // Screen readers and browser translation both key off this. A page pinned
    // to one language keeps its own (see usePinnedLanguage).
    document.documentElement.lang = documentPin ?? language;
  }, [language]);

  const setLanguage = useCallback((next: Language) => setLanguageState(next), []);
  const value = useLanguageValue(language, setLanguage);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

/**
 * The site's words, or, while `pinned` is set, one language's whatever the
 * site is set to. Choosing a language still changes the site's own.
 *
 * For a page that is in one language only, like the admin dashboard, and the
 * header and footer drawn around it. Pass the result to LanguageScope.
 */
export function usePinnedLanguage(pinned: Language | null): LanguageContextValue {
  const site = useLanguage();
  const fixed = useLanguageValue(pinned ?? site.language, site.setLanguage);

  /*
   * The document says which language the page is in, not the site. The
   * admin dashboard is English through and through, yet <html lang> kept
   * saying "ru" or "az", so a screen reader read its English with Russian or
   * Azerbaijani pronunciation. The pin is kept in a module variable because
   * the provider's own effect runs after this one on the first render and
   * would otherwise put the site's language back.
   */
  useEffect(() => {
    documentPin = pinned;
    document.documentElement.lang = pinned ?? site.language;
    return () => {
      documentPin = null;
      document.documentElement.lang = site.language;
    };
  }, [pinned, site.language]);

  return pinned === null ? site : fixed;
}

/** Hands everything inside it the words from usePinnedLanguage. */
export function LanguageScope({ value, children }: { value: LanguageContextValue; children: ReactNode }) {
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

/** The lookups for one language, shared by the site's provider and a pinned one. */
function useLanguageValue(language: Language, setLanguage: (language: Language) => void): LanguageContextValue {
  const t = useCallback((key: TranslationKey) => dictionaries[language][key] ?? en[key], [language]);

  const tn = useCallback(
    (key: TranslationKey, count: number, values: Record<string, string | number> = {}) => {
      const forms = t(key).split("|");
      // A dictionary with fewer forms than the language uses gets its last one
      // rather than nothing.
      const form = forms[Math.min(pluralIndex(language, count), forms.length - 1)];
      const filled: Record<string, string | number> = { ...values, n: count };
      return form.replace(/\{(\w+)\}/g, (whole, name: string) =>
        name in filled ? String(filled[name]) : whole
      );
    },
    [language, t]
  );

  return useMemo(() => ({ language, setLanguage, t, tn }), [language, setLanguage, t, tn]);
}

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage must be used inside a LanguageProvider.");
  return context;
}
