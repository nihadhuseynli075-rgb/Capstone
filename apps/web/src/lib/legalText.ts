import type { Language } from "./i18n";

/**
 * The privacy and terms pages, in plain words, in each site language.
 *
 * Long-form text rather than interface labels, so it lives here as whole
 * documents rather than as dozens of keys in the i18n dictionaries. The shape
 * is the same for every language, and the type below makes a missing language
 * or document a compile error, as the dictionaries do.
 *
 * DRAFT. Herdy and Nihad still have to check every sentence. The live site
 * must not show draft markers, so the pages no longer say so on screen: this
 * comment is where it is recorded. There is no contact address yet either, so
 * every paragraph with "{contact}" in it is left out until `contactAddress`
 * below is set, and then shows with the address in its place (and in the
 * footer). Likewise `whoRunsExampeak`: no line until Nihad writes one. Anything said
 * about the data must stay true to the code: what
 * is stored (Supabase tables and photo storage), what a friend sees
 * (FriendPerson and FriendProgress in packages/shared), what the AI marker is
 * sent (services/writtenMarking.ts in the API), what ChatGPT is sent to explain
 * a mistake (services/aiExplain.ts) and what deleting an account
 * removes (deleteAccount in the API's profile repository). The age rule's
 * figures are not written in: {age} and {year} are filled from MIN_ACCOUNT_AGE
 * (packages/shared) by the page, and what is kept is in accountAge in the API.
 */

export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

export interface LegalDocument {
  title: string;
  intro: string;
  sections: LegalSection[];
}

/**
 * Where people write to about these pages, or null while there is none.
 *
 * Null leaves out every paragraph that names it, rather than showing a
 * placeholder on the live site. Set it and those paragraphs come back in all
 * three languages.
 */
export const contactAddress: string | null = null;

/**
 * One line, in Nihad's own words, on who runs Exampeak, or empty while there
 * is none. Shown under "Last updated" on the privacy and terms pages.
 *
 * One entry per language he writes it in, e.g. `{ en: "…", az: "…" }`. A page
 * in a language with no entry shows the English one (marked as English for
 * screen readers), or any other there is; with none at all, nothing shows.
 */
export const whoRunsExampeak: Partial<Record<Language, string>> = {};

/** The "who runs Exampeak" line for a page in `language`, or null while there is none. */
export function whoRunsLine(language: Language): { text: string; language: Language } | null {
  const order = [language, "en", ...(Object.keys(whoRunsExampeak) as Language[])] as Language[];
  for (const candidate of order) {
    const text = whoRunsExampeak[candidate]?.trim();
    if (text) return { text, language: candidate };
  }
  return null;
}

interface LegalTexts {
  updated: string;
  privacy: LegalDocument;
  terms: LegalDocument;
}

export const legalTexts: Record<Language, LegalTexts> = {
  en: {
    updated: "Last updated: 24 December 2026",
    privacy: {
      title: "Privacy",
      intro:
        "Exampeak is a practice site for Grade 9 students. This page says, in plain words, what we keep about you, who can see it, and how to delete it.",
      sections: [
        {
          heading: "What we keep",
          paragraphs: [
            "Without an account: the tests you take, your answers and your scores. They are linked to a random code kept in your browser, not to your name.",
            "With an account: your name, your email address, your username, your profile photo if you add one, and the history of every test you take (the questions, your answers, your scores and the dates). If you have given the year you were born, also that year and when you told us.",
            "If you sign in with Google, your name, email address and photo come from your Google account.",
            "All of this is stored in Supabase, the database service the site runs on."
          ]
        },
        {
          heading: "Age",
          paragraphs: [
            "New accounts are for students aged {age} and over. We ask only for the year you were born, never the date, so a new account is open to anyone born in {year} or earlier. Accounts made before this check began are not asked.",
            "If you are younger, you can still build and take tests without an account. Friends, making tests and tests made by students need one. Without an account, your tests, answers and scores are stored on our server under a random code kept in your browser, not under your name. Clearing your browser's data for this site removes that code, so you can no longer reach those results, but it does not delete them from our server.",
            "Signing in with Google for the first time makes an account before we can ask. If the year given then is too late, we show it again so a mistake can be put right. Once it is confirmed, that new account is deleted. If it already holds tests, friends or a photo, it is not deleted but locked until we have looked at it. Tests taken before signing in are not lost: they stay under the browser's code."
          ]
        },
        {
          heading: "What stays in your browser",
          paragraphs: [
            "Your language, light or dark mode, your sign-in and the test you are in the middle of are kept in your own browser, so the site works when you come back. Clearing your browser's data for this site removes them."
          ]
        },
        {
          heading: "Who can see what",
          paragraphs: [
            "You can see everything about your own account, on your profile and in your test history.",
            "Friends you accept can see your name, username and photo, and your test figures: how many tests you have taken, your best score, your average and when you last took a test. They cannot see your answers or your email address.",
            "When you send someone a friend request, they see your name, username and photo. When someone sends you one, they see only your username until you accept.",
            "The people who run Exampeak can see the stored data, to keep the site working."
          ]
        },
        {
          heading: "Written answers and AI",
          paragraphs: [
            "Some questions ask you to write an answer in your own words. To mark it, your answer and the question are sent to an AI service: ChatGPT, made by OpenAI, or Gemini, made by Google. Your name and email address are not sent with them.",
            "If you press Explain with AI under a mistake, the question, its right answer, your answer and anything you then type are sent to the same AI service: Gemini, made by Google, or ChatGPT, made by OpenAI. Your name, email address and account are not sent, so please do not type anything personal. What you typed is checked for harmful content first. We keep the exchange on our server for about a day, so you can ask on, and do not save it to your account. The AI service may keep requests for a limited time, for example to check for misuse."
          ]
        },
        {
          heading: "Deleting it all",
          paragraphs: [
            "Go to Profile and choose Delete account. This permanently deletes your profile, your photo, your friends list and every test you have taken. It cannot be undone.",
            "Tests taken without an account are linked only to the random code in your browser, not to your name. Clearing your browser's data for this site removes that code, so you can no longer reach those tests, but it does not delete them from our server."
          ]
        },
        {
          heading: "Questions",
          paragraphs: ["If you have a question about this page, write to us at {contact}."]
        }
      ]
    },
    terms: {
      title: "Terms of use",
      intro: "The rules for using Exampeak. They are short on purpose.",
      sections: [
        {
          heading: "What Exampeak is",
          paragraphs: [
            "A practice site for Grade 9 students getting ready for their final exams. Questions in our own bank come mostly from past papers. Tests made by students hold questions they wrote themselves.",
            "Scores here are for practice. They do not predict or change your real exam result."
          ]
        },
        {
          heading: "Your account",
          paragraphs: [
            "Keep your password to yourself. If you think someone else has used your account, change your password on your profile.",
            "You need to be {age} or older to make a new account (born in {year} or earlier). If you are younger, you can use the site without one.",
            "You can delete your account at any time from your profile. The privacy page says what that removes."
          ]
        },
        {
          heading: "Being fair to others",
          paragraphs: [
            "Choose a name, username and photo that would be fine at school.",
            "Do not try to break the site, get into someone else's account, or copy the question bank.",
            "We may remove a name or photo that breaks these rules, or close an account that keeps breaking them."
          ]
        },
        {
          heading: "Mistakes",
          paragraphs: [
            "We check the questions and answers in our own bank, but some may still be wrong. Tests made by students are not checked before they are published.",
            "If you find a mistake, tell us at {contact}.",
            "The site may sometimes be unavailable, for example while it is being updated."
          ]
        },
        {
          heading: "Changes",
          paragraphs: [
            "We may change the site and these rules. When the rules change, the date at the top of this page changes too."
          ]
        }
      ]
    }
  },

  ru: {
    updated: "Обновлено 24 декабря 2026 г.",
    privacy: {
      title: "Конфиденциальность",
      intro:
        "Exampeak — сайт для подготовки к экзаменам 9 класса. Здесь простыми словами написано, что мы о вас храним, кто это видит и как всё удалить.",
      sections: [
        {
          heading: "Что мы храним",
          paragraphs: [
            "Без аккаунта: пройденные тесты, ваши ответы и баллы. Они привязаны к случайному коду, который хранится в вашем браузере, а не к вашему имени.",
            "С аккаунтом: ваше имя, адрес электронной почты, имя пользователя, фото профиля, если вы его добавите, и история всех тестов (вопросы, ваши ответы, баллы и даты). Если вы указали год рождения, — ещё этот год и дата, когда вы его указали.",
            "Если вы входите через Google, имя, адрес почты и фото берутся из вашего аккаунта Google.",
            "Всё это хранится в Supabase — сервисе баз данных, на котором работает сайт."
          ]
        },
        {
          heading: "Возраст",
          paragraphs: [
            "Новые аккаунты — для учеников от {age} лет. Мы спрашиваем только год рождения, а не дату, поэтому новый аккаунт может завести любой, кто родился в {year} году или раньше. Аккаунты, созданные до начала этой проверки, мы не спрашиваем.",
            "Если вы младше, составлять и проходить тесты можно и без аккаунта. Для друзей, создания своих тестов и тестов других учеников аккаунт нужен. Без аккаунта ваши тесты, ответы и баллы хранятся на нашем сервере под случайным кодом из вашего браузера, а не под вашим именем. Если очистить данные этого сайта в браузере, код удалится и к этим результатам больше нельзя будет вернуться, но с нашего сервера они не удалятся.",
            "При первом входе через Google аккаунт создаётся раньше, чем мы успеваем спросить. Если указанный год слишком поздний, мы покажем его ещё раз, чтобы можно было исправить ошибку. После подтверждения этот новый аккаунт удаляется. Если в нём уже есть тесты, друзья или фото, он не удаляется, а блокируется, пока мы его не проверим. Тесты, пройденные до входа, не пропадают: они остаются под кодом браузера."
          ]
        },
        {
          heading: "Что остаётся в вашем браузере",
          paragraphs: [
            "Язык, светлая или тёмная тема, ваш вход и тест, который вы сейчас проходите, хранятся в вашем браузере, чтобы сайт работал, когда вы вернётесь. Если очистить данные этого сайта в браузере, всё это удалится."
          ]
        },
        {
          heading: "Кто что видит",
          paragraphs: [
            "Всё о своём аккаунте вы видите сами: в профиле и в истории тестов.",
            "Друзья, которых вы приняли, видят ваше имя, имя пользователя и фото, а также показатели по тестам: сколько тестов вы прошли, ваш лучший и средний результат и когда был последний тест. Ваших ответов и адреса почты они не видят.",
            "Когда вы отправляете кому-то запрос в друзья, этот человек видит ваше имя, имя пользователя и фото. Когда запрос отправляют вам, отправитель видит только ваше имя пользователя, пока вы не примете запрос.",
            "Люди, которые ведут Exampeak, могут видеть сохранённые данные, чтобы сайт работал."
          ]
        },
        {
          heading: "Письменные ответы и ИИ",
          paragraphs: [
            "В некоторых заданиях нужно написать ответ своими словами. Чтобы его проверить, ваш ответ и само задание отправляются в сервис на основе ИИ: ChatGPT компании OpenAI или Gemini компании Google. Ваше имя и адрес почты вместе с ними не отправляются.",
            "Если под ошибкой нажать «Объяснить с помощью ИИ», задание, верный ответ, ваш ответ и всё, что вы затем напишете, отправляются в тот же сервис ИИ: Gemini компании Google или ChatGPT компании OpenAI. Ваше имя, адрес почты и аккаунт не отправляются, поэтому, пожалуйста, не пишите ничего личного. Написанное вами сначала проверяется на вредное содержание. Переписка остаётся на нашем сервере примерно на сутки, чтобы вы могли задать ещё вопрос, и в аккаунте не сохраняется. Сервис ИИ может хранить запросы ограниченное время, например для проверки на злоупотребления."
          ]
        },
        {
          heading: "Как всё удалить",
          paragraphs: [
            "Откройте профиль и выберите «Удалить аккаунт». Это навсегда удалит ваш профиль, фото, список друзей и все пройденные тесты. Отменить это нельзя.",
            "Тесты, пройденные без аккаунта, связаны только со случайным кодом в вашем браузере, а не с вашим именем. Если очистить данные этого сайта в браузере, этот код удалится и к этим тестам больше нельзя будет вернуться, но с нашего сервера они не удалятся."
          ]
        },
        {
          heading: "Вопросы",
          paragraphs: ["Если у вас есть вопрос об этой странице, напишите нам: {contact}."]
        }
      ]
    },
    terms: {
      title: "Условия использования",
      intro: "Правила пользования Exampeak. Они нарочно короткие.",
      sections: [
        {
          heading: "Что такое Exampeak",
          paragraphs: [
            "Сайт для девятиклассников, которые готовятся к выпускным экзаменам. Задания в нашем банке в основном взяты из экзаменов прошлых лет. В тестах, созданных учениками, есть задания, которые они написали сами.",
            "Баллы здесь тренировочные. Они не предсказывают и не меняют ваш настоящий результат на экзамене."
          ]
        },
        {
          heading: "Ваш аккаунт",
          paragraphs: [
            "Никому не сообщайте свой пароль. Если вам кажется, что кто-то другой заходил в ваш аккаунт, смените пароль в профиле.",
            "Чтобы создать новый аккаунт, вам должно быть не меньше {age} лет (год рождения — {year} или раньше). Если вы младше, пользуйтесь сайтом без аккаунта.",
            "Вы можете удалить аккаунт в любой момент в своём профиле. Что при этом удаляется, написано на странице о конфиденциальности."
          ]
        },
        {
          heading: "Уважайте других",
          paragraphs: [
            "Выбирайте имя, имя пользователя и фото, которые были бы уместны в школе.",
            "Не пытайтесь сломать сайт, войти в чужой аккаунт или скопировать банк заданий.",
            "Мы можем убрать имя или фото, которые нарушают эти правила, или закрыть аккаунт, который нарушает их снова и снова."
          ]
        },
        {
          heading: "Ошибки",
          paragraphs: [
            "Мы проверяем задания и ответы в нашем банке, но ошибки всё же возможны. Тесты, созданные учениками, перед публикацией не проверяются.",
            "Если вы нашли ошибку, напишите нам: {contact}.",
            "Иногда сайт может быть недоступен, например во время обновления."
          ]
        },
        {
          heading: "Изменения",
          paragraphs: [
            "Мы можем менять сайт и эти правила. Когда правила меняются, меняется и дата вверху этой страницы."
          ]
        }
      ]
    }
  },

  az: {
    updated: "Yenilənib: 24 dekabr 2026",
    privacy: {
      title: "Məxfilik",
      intro:
        "Exampeak 9-cu sinif şagirdlərinin imtahanlara hazırlaşması üçün saytdır. Bu səhifədə sadə sözlərlə sizin haqqınızda nəyi saxladığımız, bunu kimin gördüyü və hamısını necə silmək olduğu yazılıb.",
      sections: [
        {
          heading: "Nəyi saxlayırıq",
          paragraphs: [
            "Hesabsız: həll etdiyiniz testlər, cavablarınız və ballarınız. Onlar adınıza deyil, brauzerinizdə saxlanılan təsadüfi koda bağlıdır.",
            "Hesabla: adınız, e-poçt ünvanınız, istifadəçi adınız, əlavə etsəniz profil şəkliniz və həll etdiyiniz bütün testlərin tarixçəsi (suallar, cavablarınız, ballarınız və tarixlər). Doğum ilinizi bildirmisinizsə, həmçinin həmin il və onu bildirdiyiniz tarix.",
            "Google ilə daxil olursunuzsa, adınız, e-poçt ünvanınız və şəkliniz Google hesabınızdan götürülür.",
            "Bütün bunlar saytın işlədiyi verilənlər bazası xidməti olan Supabase-də saxlanılır."
          ]
        },
        {
          heading: "Yaş",
          paragraphs: [
            "Yeni hesablar {age} yaş və yuxarı şagirdlər üçündür. Biz tarixi deyil, yalnız doğum ilinizi soruşuruq, ona görə də {year} ilində və ya daha əvvəl doğulmuş hər kəs yeni hesab yarada bilər. Bu yoxlama başlamazdan əvvəl yaradılmış hesablardan soruşmuruq.",
            "Daha kiçiksinizsə, hesab olmadan da test qurub həll edə bilərsiniz. Dostlar, öz testini hazırlamaq və şagirdlərin hazırladığı testlər üçün hesab lazımdır. Hesab olmadan testləriniz, cavablarınız və ballarınız adınızla deyil, brauzerinizdəki təsadüfi kodla serverimizdə saxlanılır. Brauzerdə bu saytın məlumatlarını təmizləsəniz, kod silinəcək və həmin nəticələrə artıq çata bilməyəcəksiniz, lakin onlar serverimizdən silinmir.",
            "Google ilə ilk dəfə daxil olduqda hesab biz soruşmazdan əvvəl yaradılır. Bildirilən il çox gecdirsə, səhvi düzəltmək üçün onu yenidən göstəririk. Təsdiqləndikdən sonra bu yeni hesab silinir. Hesabda artıq testlər, dostlar və ya şəkil varsa, o silinmir: biz ona baxana qədər bağlı qalır. Daxil olmazdan əvvəl həll edilmiş testlər itmir: onlar brauzerin kodu ilə qalır."
          ]
        },
        {
          heading: "Brauzerinizdə nə qalır",
          paragraphs: [
            "Saytın dili, işıqlı və ya qaranlıq rejim, girişiniz və hazırda həll etdiyiniz test brauzerinizdə saxlanılır ki, qayıdanda sayt işləsin. Brauzerdə bu saytın məlumatlarını təmizləsəniz, bunlar silinəcək."
          ]
        },
        {
          heading: "Kim nəyi görür",
          paragraphs: [
            "Öz hesabınız haqqında hər şeyi profilinizdə və test tarixçənizdə görürsünüz.",
            "Qəbul etdiyiniz dostlar adınızı, istifadəçi adınızı, şəklinizi və test göstəricilərinizi görür: neçə test həll etdiyinizi, ən yaxşı və orta nəticənizi və sonuncu testi nə vaxt həll etdiyinizi. Onlar cavablarınızı və e-poçt ünvanınızı görmür.",
            "Kiməsə dostluq sorğusu göndərəndə, həmin şəxs adınızı, istifadəçi adınızı və şəklinizi görür. Kimsə sizə sorğu göndərəndə isə, siz onu qəbul edənə qədər həmin şəxs yalnız istifadəçi adınızı görür.",
            "Exampeak-i idarə edənlər saytın işləməsi üçün saxlanılan məlumatları görə bilər."
          ]
        },
        {
          heading: "Yazılı cavablar və süni intellekt",
          paragraphs: [
            "Bəzi suallarda cavabı öz sözlərinizlə yazmaq lazımdır. Onu yoxlamaq üçün cavabınız və sualın özü süni intellekt xidmətinə göndərilir: OpenAI şirkətinin ChatGPT və ya Google şirkətinin Gemini xidmətinə. Adınız və e-poçt ünvanınız onlarla birlikdə göndərilmir.",
            "Səhvin altında «Süni intellektlə izah et» düyməsini bassanız, sual, onun düzgün cavabı, sizin cavabınız və sonra yazdıqlarınız eyni süni intellekt xidmətinə göndərilir: Google şirkətinin Gemini və ya OpenAI şirkətinin ChatGPT xidmətinə. Adınız, e-poçt ünvanınız və hesabınız göndərilmir, ona görə də şəxsi heç nə yazmayın. Yazdıqlarınız əvvəlcə zərərli məzmuna görə yoxlanılır. Davam edib sual verə biləsiniz deyə yazışma təxminən bir gün serverimizdə qalır və hesabınızda saxlanılmır. Süni intellekt xidməti sorğuları məhdud müddət, məsələn, sui-istifadəni yoxlamaq üçün saxlaya bilər."
          ]
        },
        {
          heading: "Hamısını necə silmək olar",
          paragraphs: [
            "Profilə keçin və «Hesabımı sil» düyməsini seçin. Bu, profilinizi, şəklinizi, dost siyahınızı və həll etdiyiniz bütün testləri birdəfəlik silir. Bunu geri qaytarmaq olmur.",
            "Hesabsız həll edilmiş testlər adınıza deyil, yalnız brauzerinizdəki təsadüfi koda bağlıdır. Brauzerdə bu saytın məlumatlarını təmizləsəniz, həmin kod silinəcək və bu testlərə artıq çata bilməyəcəksiniz, lakin onlar serverimizdən silinmir."
          ]
        },
        {
          heading: "Suallar",
          paragraphs: ["Bu səhifə ilə bağlı sualınız varsa, bizə yazın: {contact}."]
        }
      ]
    },
    terms: {
      title: "İstifadə şərtləri",
      intro: "Exampeak-dən istifadə qaydaları. Onlar bilərəkdən qısadır.",
      sections: [
        {
          heading: "Exampeak nədir",
          paragraphs: [
            "Buraxılış imtahanlarına hazırlaşan 9-cu sinif şagirdləri üçün məşq saytı. Bankımızdakı suallar əsasən keçmiş illərin imtahanlarından götürülüb. Şagirdlərin hazırladığı testlərdə onların özlərinin yazdığı suallar var.",
            "Buradakı ballar məşq üçündür. Onlar əsl imtahan nəticənizi nə proqnozlaşdırır, nə də dəyişir."
          ]
        },
        {
          heading: "Hesabınız",
          paragraphs: [
            "Şifrənizi heç kimə deməyin. Başqasının hesabınıza girdiyini düşünürsünüzsə, profilinizdə şifrənizi dəyişin.",
            "Yeni hesab yaratmaq üçün ən azı {age} yaşınız olmalıdır ({year} ilində və ya daha əvvəl doğulmuş). Daha kiçiksinizsə, saytdan hesab olmadan istifadə edin.",
            "Hesabınızı istənilən vaxt profilinizdən silə bilərsiniz. Bunun nəyi sildiyi məxfilik səhifəsində yazılıb."
          ]
        },
        {
          heading: "Başqalarına hörmət",
          paragraphs: [
            "Məktəbdə uyğun sayılacaq ad, istifadəçi adı və şəkil seçin.",
            "Saytı sındırmağa, başqasının hesabına girməyə və ya sual bankını köçürməyə çalışmayın.",
            "Bu qaydaları pozan adı və ya şəkli silə, qaydaları təkrar-təkrar pozan hesabı isə bağlaya bilərik."
          ]
        },
        {
          heading: "Səhvlər",
          paragraphs: [
            "Bankımızdakı sualları və cavabları yoxlayırıq, amma bəzilərində yenə səhv ola bilər. Şagirdlərin hazırladığı testlər dərc edilməzdən əvvəl yoxlanılmır.",
            "Səhv tapsanız, bizə yazın: {contact}.",
            "Sayt bəzən, məsələn yenilənərkən, açılmaya bilər."
          ]
        },
        {
          heading: "Dəyişikliklər",
          paragraphs: [
            "Saytı və bu qaydaları dəyişə bilərik. Qaydalar dəyişəndə bu səhifənin yuxarısındakı tarix də dəyişir."
          ]
        }
      ]
    }
  }
};
