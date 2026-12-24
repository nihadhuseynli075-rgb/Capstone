import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { AttemptSummary, CustomDifficulty, Difficulty, DifficultyMode, Sector } from "@grade9/shared";
import {
  customDifficulties,
  customLimits,
  difficultyPresets,
  difficultiesHardestFirst,
  fullMockSector,
  levelsDrawn,
  sectorSubjects,
  sectors,
  timeForServed
} from "@grade9/shared";
import { navigate, useRouteParam } from "../app/router";
import { ResumeTestBanner } from "../components/ResumeTestBanner";
import { useAuth } from "../features/auth/AuthContext";
import { SignInAgainButton } from "../features/auth/SignInAgainButton";
import { useClaimedHistoryVersion } from "../features/auth/useHistoryClaim";
import { fill } from "../features/friends/fill";
import { needsSignInAgain } from "../features/profile/profileText";
import { saveStartedTest } from "../lib/examSession";
import { formatPercent, useLanguage, type TranslationKey } from "../lib/i18n";
import { peekIdentity } from "../lib/studentKey";
import { difficultyLabel, sectorNote, subjectLabel, testErrorText, topicLabel } from "../lib/testText";
import {
  fetchCatalog,
  fetchHistory,
  generateMockTest,
  type CatalogSubject
} from "../services/testsApi";

const difficultyModes: DifficultyMode[] = ["easy", "medium", "hard", "custom"];

type CatalogTopic = CatalogSubject["topics"][number];

/**
 * The levels of question a test draws from: Easy its own, Medium easy ones
 * too, Hard and a mixed custom test all three (see levelsDrawn).
 */
type Levels = readonly Difficulty[];

/** How many questions a topic can supply at these levels. */
function questionsAt(topic: CatalogTopic, levels: Levels): number {
  return levels.reduce((total, level) => total + topic.counts[level], 0);
}

/**
 * The count on a topic's card, for the difficulty chosen below. It used to
 * count every difficulty, so a topic reading "3 questions" could give none on
 * Easy while the summary said the bank had nothing for the choice.
 */
function topicCountText(
  topic: CatalogTopic,
  levels: Levels,
  t: (key: TranslationKey) => string,
  tn: (key: TranslationKey, count: number) => string
): string {
  if (topic.total === 0) return t("builder.noQuestions");

  const count = questionsAt(topic, levels);
  if (levels.length === difficultiesHardestFirst.length) return tn("count.questions", count);

  // "Easy + Medium", in the order the cards are in.
  const difficulty = [...levels].reverse().map((level) => difficultyLabel(t, level)).join(" + ");
  if (count === 0) return fill(t("builder.topicNoneAt"), { difficulty });
  return fill(t("builder.topicCountAt"), { questions: tn("count.questions", count), difficulty });
}

/** Why a level cannot be chosen: the topics picked have no question of it. */
const noQuestionsYet: Record<Difficulty, TranslationKey> = {
  easy: "builder.noneEasy",
  medium: "builder.noneMedium",
  hard: "builder.noneHard"
};

/** The levels a card's test is made of, where it is more than its own. */
const mixNote: Partial<Record<Difficulty, TranslationKey>> = {
  medium: "builder.mixMedium",
  hard: "builder.mixHard"
};

const presetModes: Difficulty[] = ["easy", "medium", "hard"];

/**
 * How many questions a test of this kind can draw from these topics: the
 * questions at the levels it takes. The same pool the API draws from (see
 * mockTestGenerator), so the two cannot disagree.
 */
function drawableCount(subject: CatalogSubject | null, topicIds: string[], levels: Levels): number {
  if (!subject) return 0;

  return subject.topics
    .filter((topic) => topicIds.includes(topic.id))
    .reduce((total, topic) => total + questionsAt(topic, levels), 0);
}

/** What a test of the whole subject could draw: a full mock takes every topic. */
function wholeSubjectCount(subject: CatalogSubject | undefined, levels: Levels): number {
  return subject ? drawableCount(subject, subject.topics.map((topic) => topic.id), levels) : 0;
}

/** A sector's three subjects as the catalog has them, Maths first. */
function sectorCatalog(catalog: CatalogSubject[], sector: Sector) {
  return sectorSubjects[sector].map((id) => ({ id, subject: catalog.find((item) => item.id === id) }));
}

/**
 * What a full mock of this sector can draw: every topic of its three
 * subjects. The API shares the paper out between them and gives one's
 * shortfall to the others, so the whole of what they hold is what counts.
 */
function mockCount(catalog: CatalogSubject[], sector: Sector, levels: Levels): number {
  return sectorCatalog(catalog, sector).reduce((total, { subject }) => total + wholeSubjectCount(subject, levels), 0);
}

/**
 * The level to be on: the one already chosen if there is a question of it,
 * otherwise the first, from Easy up, that has one. A Hard test without a hard
 * question was made of easier ones, and the history called it Custom (A07 of
 * the 23 Dec 2026 hunt). With nothing to draw at all the choice is left alone.
 */
export function usableMode(count: (levels: Levels) => number, current: DifficultyMode): DifficultyMode {
  if (current === "custom" || count([current]) > 0) return current;
  return presetModes.find((mode) => count([mode]) > 0) ?? current;
}

/** The same bands as the topic bars on the results screen. */
function scoreBand(percent: number): "weak" | "ok" | "strong" {
  if (percent < 50) return "weak";
  if (percent < 80) return "ok";
  return "strong";
}

/**
 * The number a custom box stands for: what it says, pulled into range, or the
 * last number it settled on while it holds no number at all.
 *
 * The box itself is left as typed until it loses focus. Clamping on every key
 * turned a 2 on the way to 20 into a 5, and the 0 then made it 50.
 */
function boxValue(text: string, settled: number, min: number, max: number): number {
  if (!/^\d+$/.test(text)) return settled;
  return Math.min(max, Math.max(min, Number(text)));
}

/** A custom number box: what is typed, and the number it last settled on. */
export function useNumberBox(initial: number, min: number, max: number) {
  const [text, setText] = useState(String(initial));
  const [settled, setSettled] = useState(initial);
  const value = boxValue(text, settled, min, max);

  return {
    text,
    value,
    // Digits only, so the box can be emptied and refilled but never holds
    // something that is not a number on its way to the request.
    change: (next: string) => setText(next.replace(/\D/g, "")),
    // A number from somewhere else, such as a test that was saved with it.
    set: (next: number) => {
      setSettled(next);
      setText(String(next));
    },
    // Shows the student the number the test will use, once they are done typing.
    settle: () => {
      setSettled(value);
      setText(String(value));
      return value;
    }
  };
}

/** Bold on the number in a sentence like "12 questions ready", wherever the language puts it. */
function withBoldNumber(text: string, count: number) {
  const at = text.indexOf(String(count));
  if (at === -1) return text;

  return (
    <>
      {text.slice(0, at)}
      <strong>{count}</strong>
      {text.slice(at + String(count).length)}
    </>
  );
}

/** The summit flag at the top of the "Your test" climb. */
function ClimbFlag() {
  return (
    <svg viewBox="0 0 28 32" focusable="false">
      <path d="M14 31V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M15 4h11l-3 4.5 3 4.5H15z" fill="currentColor" />
    </svg>
  );
}

/**
 * One stretch of the climb's path, drawn inside its own row so a waypoint
 * whose name runs to two lines (Russian, Azerbaijani) still meets the next.
 * Every row starts and ends on the middle of the rail and leans out to its
 * stop halfway down, so the rows join into one zigzag.
 */
function ClimbSegment({
  side,
  last = false,
  dashed = false,
  bare = false
}: {
  side: "left" | "right";
  last?: boolean;
  dashed?: boolean;
  bare?: boolean;
}) {
  const x = side === "right" ? 22 : 6;

  return (
    <span className="climb-seg" aria-hidden="true">
      <svg viewBox="0 0 28 100" preserveAspectRatio="none" focusable="false">
        <path
          className={dashed ? "is-dashed" : ""}
          d={last ? `M14,0 L${x},50` : `M14,0 L${x},50 L14,100`}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {!bare && <span className={`climb-dot ${last ? "is-base" : ""}`} style={{ left: `${x}px` }} />}
    </span>
  );
}

export function TestBuilderPage() {
  const { ready, user } = useAuth();
  // Guest tests moved onto the account after history was read: read it again.
  const claimedVersion = useClaimedHistoryVersion();
  const { language, t, tn } = useLanguage();
  const [catalog, setCatalog] = useState<CatalogSubject[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  // Presses of Try again after the subjects failed to load. A dropped
  // connection or a server still waking up left the builder dead until the
  // page was reloaded; this asks again, like the history page does.
  const [catalogRetries, setCatalogRetries] = useState(0);
  const [history, setHistory] = useState<AttemptSummary[] | null>(null);

  const [subjectId, setSubjectId] = useState("math");
  const [topicIds, setTopicIds] = useState<string[]>([]);
  // A full mock of a sector's three subjects instead of one subject. The
  // sector is chosen only here: a test of one subject is the same in both.
  const [fullMock, setFullMock] = useState(false);
  const [sector, setSector] = useState<Sector>("az");
  const [difficultyMode, setDifficultyMode] = useState<DifficultyMode>("easy");
  const [customDifficulty, setCustomDifficulty] = useState<CustomDifficulty>("mixed");
  const drawLevels = levelsDrawn(difficultyMode, customDifficulty);
  // The level the student was moved from, when what they chose since has no
  // question of it. Not said of the level the builder itself starts on.
  const [movedFrom, setMovedFrom] = useState<Difficulty | null>(null);
  const levelPicked = useRef(false);

  const countBox = useNumberBox(10, customLimits.minQuestions, customLimits.maxQuestions);
  const minutesBox = useNumberBox(20, customLimits.minMinutes, customLimits.maxMinutes);
  const [untimed, setUntimed] = useState(false);
  const countHintId = useId();
  const minutesHintId = useId();
  const difficultyHintId = useId();

  const [generating, setGenerating] = useState(false);
  // What went wrong rather than its sentence, so switching the site language
  // while it is on screen says it again in the new language.
  const [error, setError] = useState<{ key: TranslationKey } | { cause: unknown } | null>(null);

  // It was about the test asked for then, not about the one chosen since.
  useEffect(() => {
    setError(null);
  }, [subjectId, topicIds, fullMock, sector, difficultyMode, customDifficulty]);

  // Whether this page is still open when the test arrives: one that takes
  // long must not open over the page the student has gone to since.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const requestedSubject = useRouteParam("subject");
  // The dashboard's "practise next" sends one topic along with its subject.
  const requestedTopic = useRouteParam("topic");

  useEffect(() => {
    let active = true;
    setLoadError(null);

    fetchCatalog()
      .then((subjects) => {
        if (active) setCatalog(subjects);
      })
      .catch((cause: unknown) => {
        if (active) setLoadError(cause);
      });

    return () => {
      active = false;
    };
  }, [catalogRetries]);

  // A subject shortcut arrives as ?subject=, whether the builder is opening or
  // already open when the address changes. Otherwise start on the first subject
  // that has anything in it. Picking a subject by hand leaves the address alone,
  // so it is never undone by this.
  useEffect(() => {
    if (!catalog) return;

    // A link to a full mock: ?subject=mock-az or mock-ru.
    const requestedSector = requestedSubject ? fullMockSector(requestedSubject) : null;
    if (requestedSector) {
      setFullMock(true);
      setSector(requestedSector);
      return;
    }

    const first =
      catalog.find((subject) => subject.id === requestedSubject && subject.total > 0) ??
      catalog.find((subject) => subject.total > 0) ??
      catalog[0];

    if (first) {
      const available = first.topics.filter((topic) => topic.total > 0).map((topic) => topic.id);
      // A requested topic narrows the paper to it, but only if it still has
      // questions; otherwise the whole subject is offered as usual.
      const topics =
        first.id === requestedSubject && requestedTopic && available.includes(requestedTopic)
          ? [requestedTopic]
          : available;
      setFullMock(false);
      setSubjectId(first.id);
      setTopicIds(topics);
    }
  }, [catalog, requestedSubject, requestedTopic]);

  // Past results, for the last score on each topic. Waits for the session like
  // the history page does, or a signed-in student is asked about with the guest
  // key. A failure costs the scores and nothing else: building a test does not
  // depend on them.
  useEffect(() => {
    if (!ready) return;

    let active = true;

    fetchHistory()
      .then((rows) => {
        if (active) setHistory(rows);
      })
      .catch(() => {
        if (active) setHistory([]);
      });

    return () => {
      active = false;
    };
  }, [ready, user?.id, claimedVersion]);

  const subject = useMemo(
    () => catalog?.find((item) => item.id === subjectId) ?? null,
    [catalog, subjectId]
  );

  /**
   * The latest percentage on each topic of this subject. History comes newest
   * first, so the first result found for a topic is the one to keep. Only this
   * subject's topics count: English and Russian both have a "grammar". A full
   * mock says which subject each of its topics was in, so its topics count
   * towards their own subject.
   */
  const lastScores = useMemo(() => {
    const scores = new Map<string, number>();

    for (const attempt of history ?? []) {
      for (const topic of attempt.topicBreakdown ?? []) {
        if ((topic.subjectId ?? attempt.subjectId) !== subjectId) continue;

        if (topic.marks > 0 && !scores.has(topic.topicId)) {
          scores.set(topic.topicId, Math.round((topic.score / topic.marks) * 100));
        }
      }
    }

    return scores;
  }, [history, subjectId]);

  /** How many questions the bank can actually supply for the current choices, at these levels. */
  const countFor = (chosen: Levels) =>
    fullMock && catalog ? mockCount(catalog, sector, chosen) : drawableCount(subject, topicIds, chosen);

  const availableCount = countFor(drawLevels);

  // Another subject, topic or sector can have no question of the level chosen.
  useEffect(() => {
    if (!catalog) return;
    const usable = usableMode(countFor, difficultyMode);
    setMovedFrom(usable !== difficultyMode && levelPicked.current ? (difficultyMode as Difficulty) : null);
    setDifficultyMode(usable);
    // Only when what there is to draw from changes; a level is picked below.
  }, [catalog, subject, topicIds, fullMock, sector]);

  // The count the test will be asked for: the custom box as it would settle
  // now, so the line below never promises a number that starting would change.
  // A pace is for each paper, so a full mock asks for it three times over
  // (resolveSettings in the shared package does the same on the server).
  const papers = fullMock ? sectorSubjects[sector].length : 1;
  const requestedCount =
    (difficultyMode === "custom" ? countBox.value : difficultyPresets[difficultyMode].questionCount) * papers;

  function toggleTopic(topicId: string) {
    setTopicIds((current) =>
      current.includes(topicId)
        ? current.filter((item) => item !== topicId)
        : [...current, topicId]
    );
  }

  async function handleGenerate() {
    // The button stays focusable while a test is being built (see below), so
    // a second press is ignored here instead.
    if (generating) return;
    setError(null);

    // Settled here as well as on blur: pressing Enter, or a tap that does not
    // move focus, can start the test with a box still mid-edit.
    const questionCount = countBox.settle();
    const minutes = minutesBox.settle();

    if (!fullMock && topicIds.length === 0) {
      setError({ key: "builder.noTopic" });
      return;
    }

    // The button is disabled then too, but a test with nothing in it must not
    // be asked for whatever pressed it.
    if (availableCount === 0) return;

    const { userId } = peekIdentity();
    setGenerating(true);

    try {
      const response = await generateMockTest({
        ...(fullMock ? { sector } : { subjectId, topicIds }),
        difficultyMode,
        customDifficulty: difficultyMode === "custom" && customDifficulty !== "mixed" ? customDifficulty : undefined,
        questionCount: difficultyMode === "custom" ? questionCount : undefined,
        timeLimitMinutes: difficultyMode === "custom" ? (untimed ? null : minutes) : undefined,
        language
      });

      const active = {
        test: response.test,
        startedAt: Date.now(),
        short: response.short,
        requestedCount: response.requestedCount,
        answers: {},
        currentIndex: 0
      };
      if (saveStartedTest(active, { here: here.current, userId })) navigate("/exam");
    } catch (cause) {
      setError({ cause });
    } finally {
      setGenerating(false);
    }
  }

  if (loadError !== null) {
    return (
      <div className="stack">
        <h1>{t("builder.title")}</h1>
        {/* An alert, so a failed load is said out loud and not only painted,
            with another go: fetchCatalog keeps no failed answer, so this asks
            the server again. */}
        <p className="error-banner" role="alert">
          {testErrorText(loadError, t)}{" "}
          <button type="button" className="link-button" onClick={() => setCatalogRetries((count) => count + 1)}>
            {t("profile.retry")}
          </button>
        </p>
      </div>
    );
  }

  const intro = (
    <section>
      <h1>{t("builder.title")}</h1>
      {/* No question has an explanation yet, so this promises the score and
          the right answers, which every question has. An explanation still
          shows on the results page wherever a question has one. */}
      <p className="lede">{t("builder.lede")}</p>
    </section>
  );

  // The builder's own shape while the catalog is on its way. A line of text
  // left the footer on screen to be pushed away when the subjects arrived (a
  // layout shift over 0.1 on a slow phone), and nothing worth drawing was on
  // screen until then. The panels and their grey blocks take roughly the room
  // the real ones will.
  //
  // The panels carry the same keys here and in the loaded page below. Matched
  // by position instead, React reused the skeleton's Difficulty and summary
  // panels, far down the page, as the real Subject and Topics panels, which
  // jumped up into view when the subjects arrived (a layout shift of 0.72).
  if (!catalog || !subject) {
    return (
      <div className="stack" aria-busy="true">
        {intro}

        {/* The same two columns as the loaded page below: the steps, then the
            summary beside them on a wide screen. */}
        <div className="builder-layout">
        <div className="builder-steps">
        <section className="panel" key="subject">
          <h2>{t("builder.subject")}</h2>
          <p className="panel-hint" role="status">
            {t("builder.loading")}
          </p>
          <div className="chip-row" aria-hidden="true">
            {[0, 1, 2].map((index) => (
              <span key={index} className="skeleton skeleton-chip" />
            ))}
          </div>
        </section>

        <section className="panel" key="topics" aria-hidden="true">
          <h2>{t("builder.topics")}</h2>
          <div className="topic-grid">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <span key={index} className="skeleton skeleton-tile" />
            ))}
          </div>
        </section>

        <section className="panel" key="difficulty" aria-hidden="true">
          <h2>{t("builder.difficulty")}</h2>
          <div className="difficulty-grid">
            {[0, 1, 2, 3].map((index) => (
              <span key={index} className="skeleton skeleton-card" />
            ))}
          </div>
        </section>
        </div>

        <section className="panel summary-panel" key="summary" aria-hidden="true">
          <span className="skeleton skeleton-line" />
          <span className="skeleton skeleton-button" />
        </section>
        </div>
      </div>
    );
  }

  const bankIsEmpty = catalog.every((item) => item.total === 0);

  const shownCount = Math.min(requestedCount, availableCount);

  // Why nothing can be built yet, when that is so: no questions in the
  // subject, or no topic ticked. Otherwise the climb is drawn.
  const emptyMessage =
    !fullMock && subject.total === 0
      ? fill(t("builder.subjectEmpty"), { subject: subjectLabel(t, subject.id, subject.name) })
      : !fullMock && topicIds.length === 0
        ? t("builder.noTopic")
        : null;
  const climbReady = emptyMessage === null;

  // The waypoints, top of the path first: the chosen topics (or a full mock's
  // three subjects) in reverse, so the first one sits just above the base.
  const waypoints = (
    fullMock
      ? sectorCatalog(catalog, sector).map(({ id, subject: entry }) => ({
          id,
          label: subjectLabel(t, id, entry?.name),
          empty: wholeSubjectCount(entry, drawLevels) === 0
        }))
      : subject.topics
          .filter((topic) => topicIds.includes(topic.id))
          .map((topic) => ({
            id: topic.id,
            label: topicLabel(t, subject.id, topic.id, topic.name),
            empty: questionsAt(topic, drawLevels) === 0
          }))
  ).reverse();
  const baseSide = (climbReady ? waypoints.length : 1) % 2 === 0 ? "right" : "left";

  // The minutes the test will really have: one the bank cannot fill gets only
  // its share of them, as the API works it out. Null for an untimed test.
  const askedMinutes =
    difficultyMode === "custom"
      ? untimed
        ? null
        : minutesBox.value * papers
      : difficultyPresets[difficultyMode].timeLimitMinutes * papers;
  const servedMinutes = timeForServed(askedMinutes, shownCount, requestedCount);

  // The level at the base of the climb, in the words of its card: "Easy ·
  // 10 questions in 15 minutes", or a custom test's own numbers.
  const levelDetail =
    difficultyMode === "custom"
      ? untimed
        ? tn("count.questions", countBox.value * papers)
        : fill(t(papers > 1 ? "builder.presetDetailPerPaper" : "builder.presetDetail"), {
            questions: tn("count.questions", countBox.value),
            minutes: tn("count.minutes", minutesBox.value)
          })
      : fill(t(papers > 1 ? "builder.presetDetailPerPaper" : "builder.presetDetail"), {
          questions: tn("count.questions", difficultyPresets[difficultyMode].questionCount),
          minutes: tn("count.minutes", difficultyPresets[difficultyMode].timeLimitMinutes)
        });
  const baseLine = (
    <>
      <strong>{difficultyLabel(t, difficultyMode)}</strong>
      {" · "}
      {levelDetail}
    </>
  );

  // With nothing ticked the real problem is the topics, not the size of the
  // bank: "the bank only has 0" sent students looking for missing questions.
  const readyLine = !climbReady ? (
    <span className="summary-warning" role="status" key="empty">
      {emptyMessage}
    </span>
  ) : (
    <>
      {/* Keyed, like the warning above: the two were one element to React, and
          swapping their contents failed on a page the browser had translated,
          which took the whole builder down. */}
      <span className="climb-count-text" key="ready">{withBoldNumber(tn("builder.ready", shownCount), shownCount)}</span>
      {availableCount < requestedCount && (
        <span className="summary-warning">
          {" "}
          {fill(t("builder.short"), {
            requested: String(requestedCount),
            available: String(availableCount)
          })}
          {servedMinutes !== null &&
            servedMinutes !== askedMinutes &&
            fill(t("builder.shortTime"), { minutes: tn("count.minutes", servedMinutes) })}
        </span>
      )}
    </>
  );

  const errorBanner = error && (
    <p className="error-banner" role="alert">
      {"key" in error ? t(error.key) : testErrorText(error.cause, t, "test.errNoQuestions")}
      {"cause" in error && needsSignInAgain(error.cause) && (
        <>
          {" "}
          <SignInAgainButton />
        </>
      )}
    </p>
  );

  // Marked busy with aria-disabled rather than disabled while the test is
  // built: a disabled button drops the keyboard focus that pressed it, and a
  // failure then left the student at the top of the page.
  const startButton = (
    <button
      type="button"
      className="primary-button"
      onClick={handleGenerate}
      disabled={availableCount === 0}
      aria-disabled={generating || undefined}
    >
      {generating ? t("builder.building") : t("builder.start")}
    </button>
  );

  // The link sits wherever the language puts it in the sentence.
  const [bankEmptyBefore, bankEmptyAfter = ""] = t("builder.bankEmpty").split("{link}");

  return (
    <div className="stack">
      {intro}

      <ResumeTestBanner />

      {bankIsEmpty && (
        <p className="warning-banner">
          {bankEmptyBefore}
          <a href="#/admin">{t("builder.bankEmptyLink")}</a>
          {bankEmptyAfter}
        </p>
      )}

      {/* Steps on the left, the summary and Start beside them (redesign.css
          numbers the steps and keeps the summary in view while scrolling). */}
      <div className="builder-layout">
      <div className="builder-steps">
      <section className="panel" key="subject">
        <h2>{t("builder.subject")}</h2>
        <div className="chip-row">
          {catalog.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`chip ${!fullMock && item.id === subjectId ? "selected" : ""}`}
              // The chosen subject was shown by colour alone, so a screen
              // reader heard three identical buttons. Pressed, like the
              // difficulty cards below.
              aria-pressed={!fullMock && item.id === subjectId}
              onClick={() => {
                const topics = item.topics.filter((topic) => topic.total > 0).map((topic) => topic.id);
                setFullMock(false);
                setSubjectId(item.id);
                setTopicIds(topics);
              }}
            >
              {subjectLabel(t, item.id, item.name)}
              {sectorNote(t, item.id) && <span className="chip-sector">({sectorNote(t, item.id)})</span>}
              <span className="chip-count">{item.total}</span>
            </button>
          ))}
          {/* Maths, English and a language in one paper: the sector is
              chosen below, once this is picked. */}
          <button
            type="button"
            className={`chip ${fullMock ? "selected" : ""}`}
            aria-pressed={fullMock}
            onClick={() => setFullMock(true)}
          >
            {t("builder.fullMock")}
          </button>
        </div>
      </section>

      {fullMock ? (
        <section className="panel" key="sector">
          <h2>{t("builder.sector")}</h2>
          <p className="panel-hint">{t("builder.sectorHint")}</p>
          <div className="difficulty-grid">
            {sectors.map((item) => {
              const selected = item === sector;

              return (
                <button
                  key={item}
                  type="button"
                  className={`difficulty-card ${selected ? "selected" : ""}`}
                  aria-pressed={selected}
                  onClick={() => setSector(item)}
                >
                  <span className="difficulty-label">{t(item === "az" ? "builder.sector.az" : "builder.sector.ru")}</span>
                  {/* Each subject with what it holds, so a sector whose
                      language has no questions yet says so on its card. */}
                  <span className="difficulty-detail">
                    {sectorCatalog(catalog, item)
                      .map(({ id, subject: entry }) => `${subjectLabel(t, id, entry?.name)} (${entry?.total ?? 0})`)
                      .join(" · ")}
                  </span>
                </button>
              );
            })}
          </div>
          {sectorCatalog(catalog, sector)
            .filter(({ subject: entry }) => (entry?.total ?? 0) === 0)
            .map(({ id, subject: entry }) => (
              <p key={id} className="warning-banner" role="status">
                {fill(t("builder.mockMissing"), { subject: subjectLabel(t, id, entry?.name) })}
              </p>
            ))}
        </section>
      ) : (
      <section className="panel" key="topics">
        <h2>{t("builder.topics")}</h2>
        {/* A subject with nothing in the bank yet, such as one whose
            questions are still being collected: said plainly, rather than
            leaving a page of empty topics and "choose a topic". */}
        {subject.total === 0 && (
          <p className="warning-banner" role="status">
            {fill(t("builder.subjectEmpty"), { subject: subjectLabel(t, subject.id, subject.name) })}
          </p>
        )}
        <div className="topic-grid">
          {subject.topics.map((topic) => {
            const selected = topicIds.includes(topic.id);
            const last = lastScores.get(topic.id);
            const band = last === undefined ? "" : scoreBand(last);

            return (
              <label
                key={topic.id}
                className={`topic-option ${questionsAt(topic, drawLevels) === 0 ? "empty" : ""} ${
                  selected ? "selected" : ""
                }`}
              >
                <input type="checkbox" checked={selected} onChange={() => toggleTopic(topic.id)} />
                <span className="topic-name">{topicLabel(t, subject.id, topic.id, topic.name)}</span>
                <span className="topic-count">
                  {topicCountText(topic, drawLevels, t, tn)}
                  {/* "Not tried yet" only once something in this subject has
                      been: on a first visit it would be on every tile and say
                      nothing. Nor on a topic with no questions to try. */}
                  {last !== undefined ? (
                    <span className={`topic-last ${band}`}>
                      {" · "}
                      {fill(t("builder.lastScore"), { n: formatPercent(last, language) })}
                    </span>
                  ) : (
                    lastScores.size > 0 &&
                    topic.total > 0 && <span className="topic-last"> · {t("builder.notTried")}</span>
                  )}
                </span>
                {last !== undefined && (
                  <span className="topic-meter" aria-hidden="true">
                    <span className={`topic-meter-fill ${band}`} style={{ width: `${last}%` }} />
                  </span>
                )}
              </label>
            );
          })}
        </div>
      </section>
      )}

      <section className="panel" key="difficulty">
        <h2>{t("builder.difficulty")}</h2>
        <p className="panel-hint">{t("builder.difficultyHint")}</p>
        {/* Each card says what it can actually draw from the topics picked. The
            Hard card used to promise 50 questions with none in the bank, and
            the Start button stayed greyed out with no reason on the card. A
            level the topics have no question of cannot be chosen. */}
        <div className="difficulty-grid">
          {difficultyModes.map((mode) => {
            const selected = mode === difficultyMode;
            const drawable = countFor(levelsDrawn(mode, customDifficulty));
            const empty = mode !== "custom" && countFor([mode]) === 0;
            const note = mode === "custom" ? undefined : mixNote[mode];

            return (
              <button
                key={mode}
                type="button"
                className={`difficulty-card ${selected ? "selected" : ""}`}
                // Picks the level's colour in redesign.css.
                data-level={mode}
                onClick={() => {
                  levelPicked.current = true;
                  setMovedFrom(null);
                  setDifficultyMode(mode);
                }}
                aria-pressed={selected}
                // Left pressable while chosen, so it still shows why nothing can start.
                disabled={empty && !selected}
              >
                <span className="difficulty-label">{difficultyLabel(t, mode)}</span>
                <span className="difficulty-detail">
                  {/* Built from the preset's own numbers, so retuning a preset
                      in the shared package retunes this line in every language. */}
                  {mode === "custom"
                    ? t("builder.customDetail")
                    : fill(t(papers > 1 ? "builder.presetDetailPerPaper" : "builder.presetDetail"), {
                        questions: tn("count.questions", difficultyPresets[mode].questionCount),
                        minutes: tn("count.minutes", difficultyPresets[mode].timeLimitMinutes)
                      })}
                </span>
                {note && <span className="difficulty-detail">{t(note)}</span>}
                <span className={`difficulty-ready ${empty ? "empty" : ""}`}>
                  {mode === "custom"
                    ? fill(t("builder.customReady"), { available: String(drawable) })
                    : empty
                      ? t(noQuestionsYet[mode])
                      : fill(t("builder.presetReady"), {
                          available: String(Math.min(drawable, difficultyPresets[mode].questionCount * papers)),
                          asked: String(difficultyPresets[mode].questionCount * papers)
                        })}
                </span>
              </button>
            );
          })}
        </div>

        {movedFrom && (
          <p className="warning-banner" role="status">
            {fill(t("builder.levelMoved"), { none: t(noQuestionsYet[movedFrom]), difficulty: difficultyLabel(t, difficultyMode) })}
          </p>
        )}

        {difficultyMode === "custom" && (
          <div className="custom-settings">
            {/* Which difficulty a custom test draws from. Mixed is every
                difficulty, as custom tests always were. */}
            <label>
              {t("builder.customDifficulty")}
              <select
                value={customDifficulty}
                aria-describedby={difficultyHintId}
                onChange={(event) => setCustomDifficulty(event.target.value as CustomDifficulty)}
              >
                {customDifficulties.map((item) => (
                  <option key={item} value={item}>
                    {item === "mixed" ? t("builder.customDifficulty.mixed") : difficultyLabel(t, item)}
                  </option>
                ))}
              </select>
              <span className="field-hint" id={difficultyHintId}>
                {t("builder.customDifficultyHint")}
              </span>
            </label>

            {/* Text boxes rather than number ones, which clamp, round and
                swallow an empty value on their own terms in each browser.
                inputMode still brings up the number pad on a phone. */}
            <label>
              {t("builder.countLabel")}
              <input
                type="text"
                inputMode="numeric"
                maxLength={3}
                value={countBox.text}
                aria-describedby={countHintId}
                onChange={(event) => countBox.change(event.target.value)}
                onBlur={() => countBox.settle()}
              />
              <span className="field-hint" id={countHintId}>
                {fill(t("builder.countRange"), {
                  min: String(customLimits.minQuestions),
                  max: String(customLimits.maxQuestions)
                })}
              </span>
            </label>

            <label>
              {t("builder.minutesLabel")}
              <input
                type="text"
                inputMode="numeric"
                maxLength={3}
                value={minutesBox.text}
                disabled={untimed}
                aria-describedby={minutesHintId}
                onChange={(event) => minutesBox.change(event.target.value)}
                onBlur={() => minutesBox.settle()}
              />
              <span className="field-hint" id={minutesHintId}>
                {fill(t("builder.minutesRange"), {
                  min: String(customLimits.minMinutes),
                  max: String(customLimits.maxMinutes)
                })}
              </span>
            </label>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={untimed}
                onChange={(event) => setUntimed(event.target.checked)}
              />
              {t("builder.untimed")}
            </label>

            {/* The boxes keep their one-paper limits, so a full mock says the
                numbers are multiplied rather than showing totals to type. */}
            {papers > 1 && <p className="field-hint">{t("builder.customPerPaper")}</p>}
          </div>
        )}
      </section>
      </div>

      {/* "Your test" drawn as the chosen climb: the count at the summit flag,
          the chosen topics as waypoints going up the path (the first at the
          bottom), the level at its base, then Start. A topic with nothing at
          this level is a hollow, dashed stop. On a phone or tablet the card
          keeps the flag only and the bar below carries the one count and
          Start (redesign.css). */}
      <section
        className={`panel summary-panel climb-card ${climbReady ? "" : "is-empty"}`}
        key="summary"
        data-level={difficultyMode}
      >
        <div className="climb">
          <div className="climb-top">
            <h2>{t("builder.summaryTitle")}</h2>
            <span className="climb-flag" aria-hidden="true">
              <ClimbFlag />
            </span>
            <div className="climb-count">{readyLine}</div>
          </div>

          {climbReady ? (
            <ol className="climb-stops">
              {waypoints.map((stop, index) => (
                <li key={stop.id} className={`climb-stop ${stop.empty ? "is-hollow" : ""}`}>
                  <ClimbSegment side={index % 2 === 0 ? "right" : "left"} />
                  <span className="climb-stop-label">{stop.label}</span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="climb-gap">
              <ClimbSegment side="right" dashed bare />
              {/* Said again in the bar below on a phone, which is where it is
                  announced; here it only marks the empty climb. */}
              <span className="climb-gap-note" aria-hidden="true">
                {emptyMessage}
              </span>
            </div>
          )}

          <p className="climb-base">
            <ClimbSegment side={baseSide} last dashed={!climbReady} />
            <span className="climb-base-label">{baseLine}</span>
          </p>
        </div>

        <div className="climb-side">
          {/* An alert, so a test that could not be built is said out loud. A
              sign-in that has ended gets a way to sign in again, which comes
              back here, since pressing Start again cannot help. */}
          {errorBanner}

          {startButton}

          <p className="summary-note">{t("builder.summaryNote")}</p>
        </div>
      </section>

      {/* The bar along the bottom edge on a phone or tablet: the one count
          and Start, always one tap away. Hidden on a wide screen, where the
          card above carries both. */}
      <div className="builder-bar" data-level={difficultyMode}>
        <div className="builder-bar-count">
          <svg className="builder-bar-mark" viewBox="0 0 40 28" aria-hidden="true" focusable="false">
            <path className="builder-bar-path" d="M2,26 L12,17 L18,21 L30,8" />
            <path className="builder-bar-pole" d="M30,8 V1" />
            <path className="builder-bar-flag" d="M31,1 h8 l-2,3 l2,3 h-8 z" />
          </svg>
          <div>{readyLine}</div>
        </div>
        {errorBanner}
        {startButton}
      </div>
      </div>
    </div>
  );
}
