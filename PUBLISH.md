# Как опубликовать плагин в Community Plugins

Актуально для версии **1.21.0**. Собрано по официальным требованиям: README,
LICENSE и manifest.json в корне репозитория; GitHub-релиз с main.js,
manifest.json и styles.css; PR в obsidianmd/obsidian-releases.

## Шаг 0. Окружение (один раз)

```bash
npm install
```

После установки: официальный пакет `obsidian` (pinned к `minAppVersion`),
`moment` и `@codemirror/*` лежат в `node_modules`. Локальные заглушки
`src/obsidian.d.ts` и `src/tslib.d.ts` — только офлайн-fallback: `build.sh`
снимает их автоматически, когда пакет установлен. Заглушки не resurrect:
в репозиторий их класть не нужно.

## Шаг 1. Репозиторий

1. Создайте публичный репозиторий (владелец — Dr. Salzfass) и положите в корень
   содержимое этой сборки: `src/`, `main.js` после сборки, `manifest.json`,
   `styles.css`, `README.md`, `LICENSE`, `versions.json`, `tsconfig.json`,
   `package.json`, `package-lock.json`, `esbuild.config.mjs`, `build.sh`,
   папку `test/` и `tsconfig.test.json` — тесты нужны и ревьюерам.
2. Проверьте, что `versions.json` содержит запись `1.21.0 → minAppVersion`.

## Шаг 2. Тесты, сборка и релиз

```bash
npm run test    # 23 юнит-теста ядра; падение останавливает сборку
npm run build   # tsc → esbuild → bestzip
git tag -a 1.21.0 -m "1.21.0"
git push origin 1.21.0
```

Создайте GitHub-релиз с тегом **1.21.0** (тег обязан совпадать с `version` в
manifest.json) и приложите три файла: `main.js`, `manifest.json`, `styles.css`.

## Шаг 3. PR в obsidian-releases

Форкните `obsidianmd/obsidian-releases`, добавьте запись в
`community-plugins.json` по алфавиту:

```json
{
  "id": "pcrm",
  "name": "pCRM",
  "author": "Dr. Salzfass",
  "description": "Manage a psychotherapy practice in your vault: clients, consultations, calendar, journal, WebDAV sync and a book library with reading plans and Goodreads import.",
  "repo": "Dr-Salzfass/pcrm"
}
```

Замените `repo` на фактический адрес вашего репозитория. Проверьте JSON через
`jq empty community-plugins.json` и отправьте PR.

## Шаг 4. Что проверит ревью

- `id` без слова «obsidian», уникален; `name` без «Obsidian» и «Plugin».
- Описание ≤ 250 символов, начинается с действия, заканчивается точкой.
- `isDesktopOnly: false` — честно: Node/Electron API в коде не используются.
- `minAppVersion` соответствует минимальной версии Obsidian; `versions.json`
  сопоставляет каждую версию с `minAppVersion`.
- Нет `console.log` в продакшене, нет sample-кода, нет обфускации.
- Тег релиза совпадает с версией манифеста.
- С 1.21.0: типизация — официальный пакет `obsidian`, а не заглушка; юнит-тесты
  ядра прогоняются одной командой без сети (после `npm install`).

## Шаг 5. Скриншоты

Приложите реальные скриншоты плагина (мокапы из папки `screenshots/` — только
заготовки, замените их живыми снимками волта) в README по пути
`./screenshots/<имя>.png` — ссылки относительно репозитория переписываются
автоматически.

## Чек-лист перед релизом

- [ ] `npm install && npm run test` — 23/23 зелёные.
- [ ] `npm run build` — tsc по официальным типам, 0 ошибок.
- [ ] `versions.json` обновлён записью 1.21.0.
- [ ] Релиз с тегом 1.21.0 и тремя файлами-вложениями.
- [ ] PR отправлен, `repo` в JSON заменён на фактический.
- [ ] Живые скриншоты в README вместо заготовок.
- [ ] Дымовой прогон всех модулей в тестовом волте.
