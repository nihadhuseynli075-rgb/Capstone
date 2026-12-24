import type { Topic } from "./index";

/**
 * A topic id as it is written: lowercase, a hyphen where there was a space.
 *
 * A topic with no name of its own is shown by its id, with a capital put back
 * at the start of each word (topicName). Leave this as it is: questions
 * already saved under an id keep it, and an id written any other way would be
 * a second topic beside the first.
 */
function slugOf(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, "-");
}

/**
 * What else a starter topic is called: the Russian and Azerbaijani names the
 * site itself shows (the "topic." keys of i18n.tsx), and the ones Nihad's
 * sheets use. A question typed under one of these belongs to that topic; it
 * used to start a second topic of the same name beside it.
 */
const otherTopicNames: Record<string, readonly string[]> = {
  algebra: ["Алгебра", "Cəbr"],
  geometry: ["Геометрия", "Həndəsə"],
  functions: ["Functions", "Функции и графики", "Функции", "Funksiyalar və qrafiklər", "Funksiyalar"],
  probability: [
    "Probability", "Statistics", "Вероятность и статистика", "Вероятность", "Статистика",
    "Ehtimal və statistika", "Ehtimal", "Statistika"
  ],
  arithmetic: ["Арифметика", "Hesab"],
  "coordinate-geometry": ["Координатная геометрия", "Koordinat həndəsəsi"],
  "number-theory": ["Теория чисел", "Ədədlər nəzəriyyəsi"],
  "sets-logic": ["Sets & Logic", "Множества и логика", "Çoxluqlar və məntiq"],
  grammar: ["Грамматика", "Qrammatika"],
  vocabulary: ["Лексика", "Словарный запас", "Leksika"],
  reading: ["Reading", "Работа с текстом", "Чтение", "Oxu və anlama", "Oxu", "Oxu / mətn"],
  writing: ["Письменная речь", "Письмо", "Yazı"],
  spelling: ["Орфография", "Orfoqrafiya"],
  punctuation: ["Пунктуация", "Durğu işarələri", "Punktuasiya"],
  phonetics: ["Фонетика", "Fonetika"]
};

/** A topic name for comparing only: small letters, Azerbaijani ones as an English keyboard types them. */
function foldedName(text: string): string {
  return text
    .toLowerCase()
    .replace(/\u0307/g, "")
    .replace(/ə/g, "e")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ё/g, "е")
    .replace(/[\s-]+/g, " ")
    .trim();
}

/**
 * The topic id for what someone typed in a topic box.
 *
 * The suggestions show each topic's name beside its id, so people type either.
 * A name that belongs to a known topic is that topic - "Functions and Graphs"
 * is `functions` - rather than a second, near-identical topic that students
 * would then see beside the first. Only something not known becomes a new id.
 */
export function topicIdFor(typed: string, knownTopics: readonly Topic[]): string {
  const slug = slugOf(typed);
  const known = knownTopics.find((topic) => topic.id === slug || slugOf(topic.name) === slug);
  if (known) return known.id;

  const folded = foldedName(typed);
  const named = knownTopics.find((topic) => otherTopicNames[topic.id]?.some((name) => foldedName(name) === folded));
  return named ? named.id : slug;
}
