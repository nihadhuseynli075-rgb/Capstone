import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { answersMatch } from "@grade9/shared";

/**
 * What a typed answer may look like and still be right, and the near misses
 * that must stay wrong (hunt of 23 Dec 2026, A02, A03 and Y205).
 */

const SECONDS = "One passes through A every 36 seconds and the other every 63 seconds. Give the answer in seconds.";
const SECONDS_RU = "Одна проходит через A каждые 36 секунд, другая каждые 63 секунды. Ответ дайте в секундах.";
const SECONDS_AZ = "Biri A nöqtəsindən hər 36 saniyədən bir keçir. Cavabı saniyə ilə verin.";
const STUDENTS = "A class of 24 students has 3 teachers. How many students received an acceptable score in physics only?";
const STUDENTS_RU = "В классе 24 ученика и 3 учителя. Сколько учеников получили оценку только по физике?";
const STUDENTS_AZ = "Sinifdə 3 müəllim var. Neçə şagird qiymət alıb?";
const LINE = "A point lies on the graph of 2x + y = 5 and has x-coordinate −4. Find its y-coordinate.";
const LINE_RU = "Точка принадлежит графику уравнения 2x + y = 5, её абсцисса равна −4. Найдите её ординату.";
const AREA = "The sides of a rectangle are 4 cm and 8 cm. Find its area.";
const SPEED = "A car travels 120 km in 2 hours. Find its speed.";
const ANGLE = "Two angles of a triangle are 30° and 35°. Find the third.";
const BOARD = "A square has a perimeter of 64 meters. Find its side.";

const right: Array<[answer: string, key: string, question?: string]> = [
  // The unit written out, in each language.
  ["252 seconds", "252", SECONDS],
  ["252 s", "252", SECONDS],
  ["252 секунды", "252", SECONDS_RU],
  ["252 сек", "252", SECONDS_RU],
  ["252 saniyə", "252", SECONDS_AZ],
  ["252 SANİYƏ", "252", SECONDS_AZ],
  ["252 seconds", "252 s"],
  ["115 degrees", "115", ANGLE],
  ["115 degrees", "115°"],
  ["16 meters", "16", BOARD],
  ["16 metres", "16 m"],
  ["16 метров", "16 m"],
  ["32 cm^2", "32", AREA],
  ["32 cm2", "32", AREA],
  ["32 см²", "32 cm²"],
  ["32 square centimetres", "32 cm²"],
  ["32 кв. см", "32 cm²"],
  ["60 km/h", "60", SPEED],
  ["60 км/ч", "60 km/h"],
  ["60 км в час", "60 km/h"],
  ["20 percent", "20", "What percent of 50 is 10?"],
  ["5 манатов", "5 manat"],
  // The thing counted.
  ["7 students", "7", STUDENTS],
  ["7 учеников", "7", STUDENTS_RU],
  ["7 ученика", "7", STUDENTS_RU],
  ["7 şagird", "7", STUDENTS_AZ],
  ["4 days", "4", "In how many days will they meet?"],
  ["6 red balls", "6", "How many red balls are in the bag?"],
  ["6 красных шаров", "6", "Сколько красных шаров в мешке?"],
  // The kind of thing the question asks for, though it names no unit.
  ["45 degrees", "45", "Find the angle."],
  ["45 градусов", "45", "Найдите угол."],
  ["3 часа", "3", "Сколько времени он ехал?"],
  ["5 years", "5", "How old is Anar?"],
  ["20 percent", "20", "What percent of the price is the discount?"],
  ["45 degrees", "45", "The sides are given in centimetres. Find the angle between them."],
  // The unit a question wants something turned into (S1-5).
  ["72 km/h", "72", "Convert 20 m/s to km/h."],
  ["300 metres", "300", "Convert 0.3 km to metres."],
  ["180 minutes", "180", "Convert 3 hours to minutes."],
  ["180 минут", "180", "Переведите 3 часа в минуты."],
  ["5000 граммов", "5000", "Переведите 5 килограммов в граммы."],
  ["180 dəqiqə", "180", "3 saatı dəqiqəyə çevirin."],
  ["300 metr", "300", "0,3 kilometri metrə çevirin."],
  // Azerbaijani case endings.
  ["8 gün", "8", "9 fəhlə divarı neçə günə tikər?"],
  ["45 dəqiqə", "45", "Aysel ev tapşırığını neçə dəqiqəyə etdi?"],
  ["252 saniyə", "252", "4 dəqiqə 12 saniyə neçə saniyəyə bərabərdir?"],
  ["25 faiz", "25", "20 ədədi 80-in neçə faizini təşkil edir?"],
  ["25 faiz", "25", "20 ədədi 80 ədədinin neçə faizidir?"],
  ["80 km/saat", "80", "Avtomobil 240 km yolu 3 saata getdi. Onun sürətini tapın."],
  ["5 saat", "5", "Qatar bazar günü yola çıxdı. Yol nə qədər vaxt apardı?"],
  // Degrees, where the question shows an angle only by its sign, or asks for a temperature (S2-5).
  ["115 градусов", "115", "В треугольнике ABC ∠A = 40, ∠B = 25. Найдите ∠C."],
  ["30 градусов", "30", "Найдите α, если sin α = 1/2"],
  ["115 градусов", "115", "Найдите x на рисунке."],
  ["115 dərəcə", "115", "ABC üçbucağında ∠C-ni tapın."],
  ["60 dərəcə", "60", "Şəkildə x-i tapın."],
  ["5 градусов", "5", "На сколько изменилась температура?"],
  ["5 dərəcə", "5", "Havanın temperaturu neçə dəyişdi?"],
  // The power behind the unit, and an age or a count in the words of the question.
  ["24 santimetr kvadrat", "24", "Tərəfləri 6 sm və 4 sm olan düzbucaqlının sahəsini tapın."],
  ["24 метра квадратных", "24", "Найдите площадь комнаты в квадратных метрах."],
  ["15 years old", "15", "How old is Ali?"],
  ["12 şagird", "12", "Sinifdəki şagirdlərin sayı neçədir?"],
  ["12 kitab", "12", "Rəfdəki kitabların sayını tapın."],
  // The word the question puts in front of "how many", and a plural that is another word.
  ["в 3 раза", "3", "Во сколько раз первое число больше второго?"],
  ["в 3 раза больше", "3", "Во сколько раз больше стало книг?"],
  ["на 5 градусов", "5", "На сколько градусов потеплело?"],
  ["in 4 days", "4", "In how many days will they meet?"],
  ["3 dəfə", "3", "Sahə neçə dəfə artar?"],
  ["5 людей", "5", "Сколько человек сидит за столом?"],
  ["2 ребёнка", "2", "Сколько детей в семье?"],
  ["1 person", "1", "How many people came?"],
  ["5 nəfər", "5", "Bayrama neçə adam gəldi?"],
  // A square or cubic unit written as one word, or with a dot and no space.
  ["24 kvadratsantimetr", "24", "Tərəfləri 6 sm və 4 sm olan düzbucaqlının sahəsini tapın."],
  ["24 kvadratsantimetr", "24", "Düzbucaqlının sahəsini kvadratsantimetrlə tapın."],
  ["24 kubmetr", "24", "Otağın həcmini kub metrlə tapın."],
  ["24 kvadratmetr", "24 m²"],
  ["24 santimetrkvadrat", "24 sm²"],
  ["24 кв.см", "24 см²"],
  ["24 кубометра", "24", "Найдите объём бассейна в кубических метрах."],
  ["24", "24 kvadratsantimetr"],
  // The area is only given, and a length is what is asked for.
  ["8 cm", "8", "The area of a square is 64 cm². Find its side."],
  ["8 cm", "8", "Find the leg of a right triangle with area 24 cm²."],
  ["8 cm", "8", "The area of a square in cm² is 64. Find the side."],
  ["8 см", "8", "Найдите сторону квадрата площадью 64 см²."],
  ["8 см", "8", "Чему равна сторона квадрата, если его площадь 64 см²?"],
  ["8 sm", "8", "Sahəsi 64 sm² olan kvadratın tərəfini tapın."],
  ["64 cm³", "64", "The base area is 16 cm² and the height 4 cm. Find the volume."],
  // No square unit named anywhere: as lenient as ever.
  ["32 cm", "32", AREA],
  // Per cent, where it is asked for.
  ["20%", "20", "What percent of 50 is 10?"],
  ["20%", "20", "На сколько процентов снизилась цена?"],
  ["20%", "20", "50 ədədinin neçə faizi 10-dur?"],
  ["20%", "20", "The price was raised by x%. Find x."],
  ["60%", "60", "40% of the class are girls. What part are boys?"],
  ["4%", "4", "Цена повысилась на 20%, потом снизилась на 20%. Как изменилась цена?"],
  ["20 per cent", "20", "By what percentage did the price fall?"],
  ["35%", "35", "Calculate 25% + 10%."],
  // A decimal without its zero, a speed as it is said, and a unit only the question names.
  [".5", "0.5", "Find the probability of heads."],
  ["-,5", "-0,5"],
  ["60 kmh", "60", "Find its speed in km/h."],
  ["30 newtons", "30", "What is its weight in newtons?"],
  ["30 ньютонов", "30", "Найдите вес тела в ньютонах."],
  ["30 nyuton", "30", "Cismin çəkisini nyutonla tapın."],
  ["20 square units", "20", "Find the area in square units."],
  // Money.
  ["32 dollars", "32", "What is the new price in dollars?"],
  ["$32", "32", "What is the new price in dollars?"],
  ["32 рубля", "32", "Найдите новую цену в рублях."],
  ["a + b = 16", "16", "Find the maximum possible value of a + b."],
  // A letter in front.
  ["y = 13", "13", LINE],
  ["y=13", "13", LINE],
  ["у = 13", "13", LINE_RU],
  ["x = 4", "4", "Solve 2x + 3 = 11."],
  ["x=4", "x = 4"],
  // The same text with other signs and spaces.
  ["x>3", "x > 3"],
  ["х > 3", "x > 3"],
  ["2x-1", "2x - 1"],
  ["2x − 1", "2x - 1"],
  ["2х-1", "2x - 1"],
  ["(2;3)", "(2; 3)"],
  ["( 2 ; 3 )", "(2; 3)"],
  ["don’t", "don't"],
  ["1 000", "1000"],
  ["1000", "1 000"],
  ["12 500 manat", "12500"],
  ["x²+1", "x^2 + 1"],
  ["елка", "ёлка"],
  ["cat,dog", "cat, dog"],
  // Ready-made fractions.
  ["1/2", "½"],
  ["0.5", "½"],
  ["½", "1/2"],
  ["2.75", "2¾"],
  ["2 2/3", "2⅔"],
  ["8/3", "2⅔"],
  ["-0,5", "-½"],
  // As always.
  ["16 cm", "16"],
  ["115", "115°"],
  ["2/10", "1/5"],
  ["5", "5m"]
];

const wrong: Array<[answer: string, key: string, question?: string]> = [
  // Another number.
  ["251 seconds", "252", SECONDS],
  ["25.2 seconds", "252", SECONDS],
  ["8 students", "7", STUDENTS],
  ["-7 students", "7", STUDENTS],
  ["y = 12", "13", LINE],
  ["y = -13", "13", LINE],
  ["10 000", "1000"],
  ["1 00", "100"],
  ["1 000", "1"],
  // Another unit.
  ["252 minutes", "252", SECONDS],
  ["252 min", "252", SECONDS],
  ["252 минуты", "252", SECONDS_RU],
  ["252 мин", "252", SECONDS_RU],
  ["252 dəqiqə", "252", SECONDS_AZ],
  ["252 hours", "252", SECONDS],
  ["252 days", "252", SECONDS],
  ["252 minutes", "252 s"],
  ["180 minutes", "180", "How many seconds are there in 3 minutes?"],
  ["16 centimeters", "16", BOARD],
  ["16 meters", "16 cm"],
  ["32 cm^3", "32 cm²"],
  ["32 cm^2", "32 cm"],
  ["60 m/s", "60", SPEED],
  ["60 km/h", "60 m/s"],
  ["60 km/h", "60 km"],
  ["0.5 percent", "0.5", "Find the probability."],
  ["180 seconds", "180", "Convert 3 hours to minutes."],
  ["180 секунд", "180", "Переведите 3 часа в минуты."],
  ["180 saniyə", "180", "3 saatı dəqiqəyə çevirin."],
  ["3 hours", "3", "Convert 3 hours to minutes."],
  ["8 həftə", "8", "9 fəhlə divarı neçə günə tikər?"],
  ["12 qələm", "12", "Rəfdəki kitabların sayını tapın."],
  ["12 metr", "12", "Rəfdəki kitabların sayını tapın."],
  ["24 santimetr kub", "24", "Düzbucaqlının sahəsini kvadrat santimetrlə tapın."],
  // A length where an area or a volume is asked for (S1-6).
  ["24 centimetres", "24", "A rectangle is 6 cm by 4 cm. Find its area in square centimetres."],
  ["64 centimetres", "64", "A cube has an edge of 4 cm. What is its volume in cubic centimetres?"],
  ["24 сантиметра", "24", "Найдите его площадь в квадратных сантиметрах."],
  ["24 santimetr", "24", "Düzbucaqlının sahəsini kvadrat santimetrlə tapın."],
  ["250 cm", "250", "Convert 0.025 m² to square centimetres."],
  ["250 cm", "250", "How many square centimetres of paper are needed?"],
  ["250 cm", "250", "A square has an area of 500 cm². Find the area of half of it."],
  ["250 cm", "250 cm²"],
  ["250 см", "250", "Найдите площадь прямоугольника в кв.см"],
  ["250 см", "250", "Площадь квадрата 500 см². Найдите площадь его половины."],
  ["250 sm", "250", "Düzbucaqlının sahəsi neçə sm²-dir?"],
  ["64 cm", "64", "Find the volume of the cube in cm³."],
  ["64 см", "64", "Найдите объём куба в кубических сантиметрах."],
  ["64 sm", "64", "Kubun həcmini kub santimetrlə tapın."],
  ["24 kubsantimetr", "24 sm²"],
  ["20 см", "20", "Чему равна площадь прямоугольника со сторонами 5 см и 4 см (в см²)?"],
  // Per cent, where nobody asks for it.
  ["0.5%", "0.5", "Find the probability of heads."],
  ["0,5%", "0,5", "Найдите вероятность события."],
  ["0,5%", "0,5", "Hadisənin ehtimalını tapın."],
  ["36%", "36", "A coat costs 45 dollars. It is reduced by 20%. What is the new price?"],
  ["10%", "10", "Find 20% of 50."],
  ["10 percent", "10", "Find 20% of 50."],
  // Not what the question asks its answer in.
  [".5", "5"],
  ["60 kmh", "60", "Find its speed in m/s."],
  ["30 joules", "30", "What is its weight in newtons?"],
  ["20 units", "20", "Find the area in square units."],
  ["5 baskets", "5", "How many apples are in baskets?"],
  // A unit of something the question does not ask for (R1223-Nihad-A02).
  ["252 metres", "252", SECONDS],
  ["252 degrees", "252", SECONDS],
  ["252 метра", "252", SECONDS_RU],
  ["252 градуса", "252", SECONDS_RU],
  ["252 kiloqram", "252", SECONDS_AZ],
  ["7 metres", "7", STUDENTS],
  ["7 градусов", "7", STUDENTS_RU],
  ["7 kilometr", "7", STUDENTS_AZ],
  ["3 kilometers", "3", "A train travels 180 km at 60 km/h. How many hours does the trip take?"],
  ["3 km/h", "3", "A train travels 180 km at 60 km/h. How many hours does the trip take?"],
  ["3 kilometr", "3", "Qatar 180 km yolu 60 km/saat sürətlə getdi. Neçə saat yolda oldu?"],
  ["60 hours", "60", "A car travels 120 km in 2 hours. Find its speed in km/h."],
  ["60 kilometers", "60", SPEED],
  ["14 years", "14", "Find the sum of all integer solutions of the inequality −3 ≤ 2x ≤ 11."],
  ["3 часа", "3", "Поезд ехал 3 часа. Сколько километров он прошёл?"],
  ["4 manats", "4", "A pen costs 3 manats. How many pens can be bought for 12 manats?"],
  ["$3", "3", "How many hours does the trip take?"],
  ["32 euros", "32", "What is the new price in dollars?"],
  ["10 red balls", "10", "A bag has 3 red and 7 blue balls. How many balls are in the bag?"],
  ["a - b = 16", "16", "Find the maximum possible value of a + b."],
  ["a + b = 16", "16", "Find the value of a + b + c."],
  // Another thing, or a word that changes the number.
  ["в 4 раза", "3", "Во сколько раз первое число больше второго?"],
  ["на 3", "3", "Во сколько раз первое число больше второго?"],
  ["в 3 раза", "3", "На сколько первое число больше второго?"],
  ["5 women", "5", "How many men came?"],
  ["7 teachers", "7", STUDENTS],
  ["7 учителей", "7", STUDENTS_RU],
  ["7 müəllim", "7", STUDENTS_AZ],
  ["7 apples", "7", STUDENTS],
  ["7 students", "7"],
  ["3 thousand", "3", "There are 3 thousand people in a town. How many thousand are adults?"],
  ["3 тысячи", "3", "Сколько тысяч жителей в городе?"],
  ["3 половины", "3", "Сколько половин в целом?"],
  // Another letter, or a letter that belongs to the answer.
  ["x = 13", "13", LINE],
  ["x = 13", "13", LINE_RU],
  ["z = 13", "13", LINE],
  ["y = 4", "x = 4"],
  ["4", "x = 4"],
  ["5", "5x"],
  ["5x", "5", "Simplify 2x + 3x."],
  ["5x", "5m"],
  // Another sign, order or bracket.
  ["-4", "4"],
  ["x<3", "x > 3"],
  ["x>=3", "x > 3"],
  ["2x+1", "2x - 1"],
  ["(3;2)", "(2; 3)"],
  ["[2;3)", "(2; 3)"],
  ["1, 5", "1,5"],
  ["1; 5", "1,5"],
  ["2 3", "23"],
  ["21/2", "2½"],
  ["2 1/2", "21/2"],
  ["x2", "x²"],
  ["4²", "4"],
  ["0.33", "⅓"],
  ["0.7", "⅔"],
  ["dont", "don't"],
  ["кто - то", "кто-то"],
  ["alti", "altı"],
  ["b", "в"]
];

describe("a typed answer that says the same", () => {
  for (const [answer, key, question] of right) {
    test(`"${answer}" is right for "${key}"`, () => assert.equal(answersMatch(answer, key, question), true));
  }
});

describe("a near miss stays wrong", () => {
  for (const [answer, key, question] of wrong) {
    test(`"${answer}" is wrong for "${key}"`, () => assert.equal(answersMatch(answer, key, question), false));
  }
});

/*
 * A right answer of a number with one letter straight behind it, and only the
 * number typed (A14 of the 23 Dec 2026 hunt): "5" for "5m" is wrong where the m
 * is an algebra letter, and right where it is metres.
 */
const letterIsAlgebra: Array<[bare: string, key: string, question: string]> = [
  ["5", "5m", "Simplify 2m + 3m."],
  ["5", "5m", "What is 2m + 3m?"],
  ["5", "5m", "Work out 8m − 3m"],
  ["10", "10m", "A rectangle has sides 2m and 3m. Write its perimeter in terms of m."],
  ["4", "4m", "Solve for m: 8m = 2n"],
  ["6", "6m²", "Simplify 2m × 3m."],
  ["3", "3m²", "What is m² + 2m²?"],
  ["7", "7g", "Collect like terms: 4g + 3g"],
  ["5", "5s", "2s + 3s = ?"],
  ["5", "5h", "Simplify the expression 7h - 2h"],
  ["9", "9l", "4l + 5l"],
  ["5", "5m", "Упростите выражение 2m + 3m."],
  ["5", "5м", "Сколько будет 2м + 3м?"],
  ["7", "7с", "Приведите подобные слагаемые: 4с + 3с"],
  ["5", "5m", "2m + 3m ifadəsini sadələşdirin."],
  ["5", "5q", "2q + 3q cəmini tapın."]
];

const letterIsUnit: Array<[bare: string, key: string, question: string]> = [
  ["5", "5m", "How many metres of rope are left?"],
  ["5", "5m", "Two ropes, 2 m and 3 m, are tied together. How much rope is that?"],
  ["5", "5m", "What is the length of a rope made of 2m + 3m?"],
  ["10", "10m", "A rectangle has sides 2m and 3m. Find its perimeter."],
  ["13", "13m", "AB = 5m, BC = 12m and angle B is 90°. Find AC."],
  ["6", "6m²", "A room is 2m by 3m. What is its area?"],
  ["6", "6m²", "How much carpet covers the floor, in m²?"],
  ["6", "6m2", "Find the floor space (m²)."],
  ["20", "20m", "A stone falls for 2s at 10m/s. Where is it then?"],
  ["5", "5m", "A plank of 520cm is cut by 20cm. What is left, in m?"],
  ["40", "40g", "What is the mass of 8 sweets of 5g + 0g?"],
  ["5", "5g", "One pill is 2 grams and one is 3 grams. Together?"],
  ["12", "12s", "How long does the light take?"],
  ["12", "12s", "The first runner needs 5 s and the second 7 s. Together?"],
  ["3", "3h", "When does the train arrive, counted from noon?"],
  ["2", "2l", "Find the capacity of the jug."],
  ["5", "5м", "Найдите длину верёвки: 2м + 3м."],
  ["5", "5м", "Сколько метров ткани осталось?"],
  ["7", "7ч", "Сколько времени шёл поезд?"],
  ["5", "5m", "İpin uzunluğunu tapın: 2m + 3m."],
  ["5", "5m", "Neçə metr parça qaldı?"],
  ["30", "30m", "A snail climbs 10m + 20m. Total?"],
  ["7", "7l", "3l + 4l su qarışdırıldı."],
  // Any story may be about the unit.
  ["12", "12m", "Ali runs 5m + 7m. How much is that?"],
  ["8", "8g", "4g + 4g of gold is melted together."],
  ["4", "4m", "A rod is cut: 6m - 2m."],
  ["7", "7м", "10м - 3м ткани"],
  ["5", "5с", "Поезд проехал тоннель за 2с + 3с."],
  // Neither can be told: as it always was.
  ["5", "5m", "What is the answer?"],
  ["12", "12s", "Read the clock."]
];

describe("a number without the letter behind it", () => {
  for (const [bare, key, question] of letterIsAlgebra) {
    test(`"${bare}" is wrong for "${key}": ${question}`, () => {
      assert.equal(answersMatch(bare, key, question), false);
      assert.equal(answersMatch(key, key, question), true);
      assert.equal(answersMatch(`${bare} ${key.slice(bare.length)}`, key, question), true);
    });
  }
  for (const [bare, key, question] of letterIsUnit) {
    test(`"${bare}" is right for "${key}": ${question}`, () => assert.equal(answersMatch(bare, key, question), true));
  }
});
