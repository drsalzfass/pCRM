# pCRM

A lightweight CRM for psychotherapists that lives inside your Obsidian vault:
client cards, consultation notes, and two-way synchronization with your own
Nextcloud — your data never leaves your cloud.

## Why

Therapists in private practice often keep session notes in a text editor, a
notes app, or paper. pCRM brings the bookkeeping into Obsidian: one folder per
practice, one file per client and per consultation, plain Markdown everywhere.

## Features

- **Clients.** A quick form creates a client card with phone, date and place of
  birth, gender, marital status and an "in therapy" flag. Name suggestions
  appear as you type, duplicate names are numbered automatically.
- **Consultations.** Date, start time, duration, format (in person / online),
  fee and presenting request. The presenting request is carried over from the
  client's most recent session so you can start writing right away.
- **Consultation history in the client card.** Every new consultation is
  automatically linked in the client's card — newest first.
- **Templates.** Client and consultation templates are plain Markdown files
  (default folder `_ШАБЛОНЫ`). Built-in templates can be written to your vault
  with one command and then edited freely.
- **Two-way sync with Nextcloud.** Changes are uploaded and downloaded through
  WebDAV. New folders created on another device are picked up automatically.
  Conflicts are never lost: the losing copy is saved to `Практика/Конфликты`.
  Deletions are synced (optional) and respect Obsidian's trash preference.
- **Home page.** A note that opens at startup and when the last tab is closed.
- **Mobile and tablet.** Touch-friendly forms, 16 px inputs, comfortable tap
  targets.
- **Two languages.** English and Russian, chosen automatically.

## Commands

- New client
- New consultation
- Create template files
- Sync now
- Open home page

## Installation

### From Obsidian Community Plugins

Once approved, search for **pCRM** in the Community Plugins browser.

### Manual

1. Download `main.js`, `manifest.json` and `styles.css` from the
   [latest release](../../releases/latest).
2. Put them into `<vault>/.obsidian/plugins/pcrm/`.
3. Reload Obsidian and enable the plugin.

## First steps

1. Run **Create template files** from the command palette — the client and
   consultation templates are written to `_ШАБЛОНЫ/`.
2. Create your first client and consultation from the ribbon or the command
   palette.
3. (Optional) Set up Nextcloud sync: server address, username, app password
   and a folder on the server. Use **Test connection** to verify.

## Privacy

pCRM is designed for confidential work. All data stays in your vault and, if
configured, in your own Nextcloud account — there is no third-party server.
Client notes are stored as plain Markdown, so treat your vault and cloud
credentials with the same care as any confidential record.

## Data model

Consultation notes use YAML frontmatter, which makes them readable by other
tools (Dataview, Bases):

```yaml
---
date: 2026-12-09
time: 14:00
duration: 50
format: Очная консультация
cost: 3500
tags:
- консультация
client: Анна
---
```

# pCRM

Облегченная CRM для психотерапевтов, которая работает внутри вашего хранилища в Obsidian:
карточки клиентов, записи консультаций и двусторонняя синхронизация с вашим собственным
Nextcloud — ваши данные никогда не покинут ваше облако.

## Зачем

Психотерапевты, ведущие частную практику, часто ведут записи о сеансах в текстовом редакторе,
приложении для заметок или на бумаге. pCRM позволяет вести учет в Obsidian: по одной папке на
каждую практику, по одному файлу на каждого клиента и на каждую консультацию, везде используется простой формат Markdown.

## Возможности

- **Клиенты.** С помощью быстрой формы создается карточка клиента с указанием номера телефона, даты и места
рождения, пола, семейного положения и отметки о том, что клиент проходит психотерапию. Предлагаемые варианты имени
 появляются по мере ввода, повторяющиеся имена нумеруются автоматически.
- **Консультации.** Дата, время начала, продолжительность, формат (очно / онлайн),
стоимость и запрос на консультацию. Запрос на консультацию берется из последней записи о сеансе клиента,
поэтому вы можете сразу приступить к записи.
- **История консультаций в карточке клиента.** Каждая новая консультация автоматически
добавляется в карточку клиента — в хронологическом порядке.
- **Шаблоны.** Шаблоны для клиентов и консультаций представляют собой файлы в формате Markdown.
 (папка по умолчанию `_ШАБЛОНЫ`). Встроенные шаблоны можно записать в хранилище
 с помощью одной команды, а затем свободно редактировать. 
- **Двусторонняя синхронизация с Nextcloud.** Изменения загружаются и выгружаются через
 WebDAV. Новые папки, созданные на другом устройстве, добавляются автоматически. 
  Конфликты никогда не приводят к потере данных: проигрывающая копия сохраняется в папке `Practice/Conflicts'.
  Удаления синхронизируются (по желанию) и соответствуют настройкам корзины в Obsidian. 
- **Домашняя страница.** Заметка, которая открывается при запуске и при закрытии последней вкладки. 
- **Для мобильных устройств и планшетов.** Удобные сенсорные формы, поля ввода размером 16 пикселей, удобные тапы. 
- **Два языка.** Английский и русский, выбираются автоматически. 

## Команды

- Новый клиент
- Новая консультация
- Создать файлы шаблонов
- Синхронизировать сейчас
- Открыть домашнюю страницу

## Установка

### Из плагинов сообщества Obsidian

После одобрения найдите **pCRM** в браузере плагинов сообщества. 

### Ручная установка

1. Скачайте `main.js`, `manifest.json` и `styles.css` из
   [последнего релиза](../../releases/latest).
2. Поместите их в `<vault>/.obsidian/plugins/pcrm/`.
3. Перезагрузите Obsidian и включите плагин.

1. Запустите **Создание файлов шаблонов** из палитры команд — шаблоны клиента и консультации будут записаны в `_ШАБЛОНЫ/`.
2. Создайте своего первого клиента и консультацию с помощью ленты или команды
   палитра.
3. (Необязательно) Настройте синхронизацию с Nextcloud: адрес сервера, имя пользователя, пароль для приложения и папку на сервере. Для проверки используйте **тестирование подключения**.

## Конфиденциальность

pCRM предназначена для конфиденциальной работы. Все данные хранятся в вашем хранилище и, если настроено, в вашей учетной записи Nextcloud — никаких сторонних серверов. 
Заметки клиентов хранятся в формате Markdown, поэтому относитесь к своему хранилищу и учетным данным в облаке с такой же осторожностью, как к любым конфиденциальным данным. 

## Модель данных

Заметки о консультациях содержат фронтиспис в формате YAML, что делает их доступными для чтения в других
инструментах (Dataview, Bases):

```yaml
---
дата: 2026-12-09
время: 14:00
длительность: 50
формат: Очно
стоимость: 3500
tags:
  - консультация
клиент: Анна
---
```
