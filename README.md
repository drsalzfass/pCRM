# pCRM

A lightweight CRM for psychotherapists that lives inside your Obsidian vault:
client cards, consultation notes, a calendar, a daily journal and two-way
WebDAV synchronization — your data never leaves your cloud.

## Why

Therapists in private practice often keep session notes in a text editor, a
notes app, or paper. pCRM brings the bookkeeping into Obsidian: one folder per
practice, one file per client and per consultation, plain Markdown everywhere.

## Features

- **Clients.** A quick form creates a client card with phone, date and place of
  birth, gender, marital status and an "in therapy" flag. Name suggestions
  appear as you type, duplicate names are numbered automatically.
- **Consultations.** Date, start time, duration, fee and presenting request.
  The presenting request is carried over from the client's most recent session
  so you can start writing right away. Consultations are filed by year and
  month automatically.
- **Consultation history in the client card.** Every new consultation is
  automatically linked in the client's card — newest first.
- **Calendar.** A month view highlights days with consultations and free days;
  a click on a day opens or creates that day's note.
- **Daily journal.** Per-day notes with a task checklist and a dedicated
  visual style.
- **Home page.** Quick actions (new client, new consultation) and counters of
  clients and consultations this month.
- **Templates.** Client, consultation and daily templates are plain Markdown
  files (default folder `_ШАБЛОНЫ`). The "Create structure" button in the
  settings writes the built-in templates to your vault, and you can then edit
  them freely.
- **Synchronization.** Two-way WebDAV sync of the whole vault with your own
  server. Nextcloud and Yandex Disk are supported out of the box.

## Commands

- **Open home page** — the quick-actions dashboard.
- **New client** — create a client card.
- **New consultation** — create a consultation note.
- **Open calendar** — the month calendar panel.
- **Sync now** — run the exchange immediately, without waiting for the
  interval.

## Installation

### From Obsidian Community Plugins

Search for "pCRM" in the Community plugins tab and install it.

### Manual

1. Download `main.js`, `manifest.json` and `styles.css` from the latest
   release.
2. Put them into `<vault>/.obsidian/plugins/pcrm/`.
3. Enable the plugin in the settings.

## First steps

1. Set the interface language and check the folder names in the settings —
   every folder name is editable, and switching the language renames the
   folders on disk, updating links inside notes.
2. Press **Create structure** in the settings: all working folders and
   template files are created.
3. Add your first client with the **New client** command or from the home
   page.

## Synchronization

- **Nextcloud.** Choose Nextcloud as the service and enter the cloud address
  (for example, `https://cloud.example.com`) and your username. The WebDAV
  endpoint (`https://…/remote.php/dav/files/USERNAME`) is generated
  automatically. Use an app password, not your login password.
- **Yandex Disk.** Choose Yandex Disk as the service — the address
  (`https://webdav.yandex.ru`) is filled in automatically. You need an app
  password created at id.yandex.ru → Security → App passwords.
- **Other WebDAV.** Choose "Other (manual)" and enter the full WebDAV address
  yourself.

The sync covers the whole vault, excluding Obsidian service data (`.obsidian`,
hidden files) and the plugin's own journal. Files are exchanged by a stamp
journal; concurrent edits on two devices are resolved in favor of the newer
version. Two-way deletion is optional; fresh edits (a file changed after the last exchange) are protected and are uploaded instead of being deleted. The settings include one-way sync buttons: "Download from server" (the server overwrites local files) and "Upload to server" (local files overwrite the server). All folder names are configurable in
the settings, and the server container folder name is set separately. Folder structure is preserved: parent folders are created on the server before upload, and a failure on a single file no longer breaks the exchange.

## Privacy

Nothing leaves your machine except the files you sync to your own server. The
plugin talks only to the WebDAV endpoint you configure — no analytics, no
third-party services.

## Data model

The default folder layout (every name is configurable):

```
Практика/
  Клиенты/           one card per client
  Консультации/      ГГГГ/ММ/ГГГГ-ММ-ДД ЧЧ-ММ.md
Проекты/
Энциклопедия/
Ежедневник/          one note per day, with a task checklist
Заметки/
Книги/
Обучение/            Лекции, Семинары, Тренинги
_ФАЙЛЫ/              attachments
_ШАБЛОНЫ/            editable templates
```

Client card frontmatter: `фио`, `имя`, `отчество`, `фамилия`, `дата рождения`,
`место рождения`, `пол`, `семейное положение`, `контактный телефон`,
`в терапии`, `создан`.

Consultation note frontmatter: `клиент`, `дата консультации`,
`время консультации`, `длительность`, `стоимость`, `запрос`.

Daily note frontmatter: `дата`, `дата создания`, `cssclasses: pcrm-daily`.

# pCRM

Лёгкий CRM для психотерапевта внутри вашего хранилища Obsidian: карточки
клиентов, заметки консультаций, календарь, ежедневник и двусторонняя
синхронизация по WebDAV — данные остаются в вашем облаке.

## Зачем

Частнопрактикующие психологи часто ведут записи сеансов в текстовом редакторе,
заметках или на бумаге. pCRM переносит учёт в Obsidian: одна папка практики,
один файл на клиента и на консультацию, везде обычный Markdown.

## Возможности

- **Клиенты.** Быстрая форма создаёт карточку с телефоном, датой и местом
  рождения, полом, семейным положением и признаком «в терапии». Имена
  подсказываются при вводе, повторяющиеся имена нумеруются автоматически.
- **Консультации.** Дата, время начала, длительность, стоимость и запрос.
  Запрос переносится из последней консультации клиента, чтобы можно было
  сразу писать. Консультации автоматически раскладываются по годам и месяцам.
- **История консультаций в карточке клиента.** Каждая новая консультация
  автоматически попадает в список в карточке — свежие сверху.
- **Календарь.** Панель месяца подсвечивает дни с консультациями и свободные
  дни; клик по дню открывает или создаёт заметку дня.
- **Ежедневник.** Заметки по датам со списком задач и отдельным оформлением.
- **Главная страница.** Быстрые действия (новый клиент, новая консультация) и
  счётчики клиентов и консультаций за месяц.
- **Шаблоны.** Шаблоны клиента, консультации и ежедневника — обычные
  Markdown-файлы (папка `_ШАБЛОНЫ`). Кнопка «Создать структуру» в настройках
  записывает встроенные шаблоны в хранилище, дальше их можно править свободно.
- **Синхронизация.** Двусторонний обмен всем хранилищем с вашим собственным
  сервером по WebDAV. Nextcloud и Яндекс Диск поддерживаются из коробки.

## Команды

- **Открыть главную страницу** — панель быстрых действий.
- **Новый клиент** — создать карточку клиента.
- **Новая консультация** — создать заметку консультации.
- **Открыть календарь** — панель календаря месяца.
- **Синхронизировать сейчас** — запустить обмен немедленно, без ожидания
  интервала.

## Установка

### Из плагинов сообщества

Найдите «pCRM» на вкладке плагинов сообщества и установите.

### Ручная установка

1. Скачайте `main.js`, `manifest.json` и `styles.css` из последнего релиза.
2. Положите их в `<хранилище>/.obsidian/plugins/pcrm/`.
3. Включите плагин в настройках.

## Первые шаги

1. Выберите язык интерфейса и проверьте имена папок в настройках — каждое имя
   можно изменить, а смена языка переименовывает папки на диске, обновляя
   ссылки в заметках.
2. Нажмите **Создать структуру** в настройках: создадутся все рабочие папки и
   файлы шаблонов.
3. Добавьте первого клиента командой **Новый клиент** или с главной страницы.

## Синхронизация

- **Nextcloud.** Выберите Nextcloud как сервис и укажите адрес облака
  (например, `https://cloud.example.com`) и имя пользователя. WebDAV-адрес
  (`https://…/remote.php/dav/files/ИМЯ_ПОЛЬЗОВАТЕЛЯ`) подставится
  автоматически. Используйте пароль приложения, а не пароль входа.
- **Яндекс Диск.** Выберите Яндекс Диск — адрес (`https://webdav.yandex.ru`)
  подставится автоматически. Понадобится пароль приложения: id.yandex.ru →
  Безопасность → Пароли приложений.
- **Другой WebDAV.** Выберите «Другой (вручную)» и укажите полный WebDAV-адрес
  самостоятельно.

Синхронизация охватывает всё хранилище, кроме служебных данных Obsidian
(`.obsidian`, скрытые файлы) и журнала штампов плагина. Обмен ведётся по
журналу штампов; одновременные правки с двух устройств решаются в пользу
более свежей версии. Двустороннее удаление включается отдельно: свежие правки (файл, изменённый после последнего обмена) защищены — такой файл выгружается вместо удаления. В настройках есть кнопки направленного обмена: «Загрузить с сервера» (сервер перезаписывает локальные файлы) и «Выгрузить на сервер» (локальные файлы перезаписывают сервер). Все имена
папок настраиваются, имя папки-контейнера на сервере задаётся отдельно. Структура папок сохраняется: перед выгрузкой файла плагин создаёт недостающие папки на сервере, а сбой на отдельном файле не прерывает обмен.

## Конфиденциальность

Ничего не покидает ваш компьютер, кроме файлов, которые вы синхронизируете со
своим сервером. Плагин обращается только к настроенному вами WebDAV-адресу —
без аналитики и сторонних сервисов.

## Модель данных

Стандартная структура папок (все имена настраиваются):

```
Практика/
  Клиенты/           одна карточка на клиента
  Консультации/      ГГГГ/ММ/ГГГГ-ММ-ДД ЧЧ-ММ.md
Проекты/
Энциклопедия/
Ежедневник/          заметка на каждый день, со списком задач
Заметки/
Книги/
Обучение/            Лекции, Семинары, Тренинги
_ФАЙЛЫ/              вложения
_ШАБЛОНЫ/            редактируемые шаблоны
```

Frontmatter карточки клиента: `фио`, `имя`, `отчество`, `фамилия`,
`дата рождения`, `место рождения`, `пол`, `семейное положение`,
`контактный телефон`, `в терапии`, `создан`.

Frontmatter консультации: `клиент`, `дата консультации`,
`время консультации`, `длительность`, `стоимость`, `запрос`.

Frontmatter ежедневника: `дата`, `дата создания`, `cssclasses: pcrm-daily`.
