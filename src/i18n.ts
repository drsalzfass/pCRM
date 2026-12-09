// i18n — словарь интерфейса pCRM. Ключи — русские строки,
// английские переводы применяются автоматически при нерусской локали.

type Dict = Record<string, string>;

const en: Dict = {
  // --- Лента и команды ---
  'Новый клиент': 'New client',
  'Новая консультация': 'New consultation',
  'Синхронизировать сейчас': 'Sync now',
  'Открыть главную страницу': 'Open home page',

  // --- Диалог нового клиента ---
  'Имя клиента': 'Client name',
  'Телефон': 'Phone',
  'Дата рождения': 'Date of birth',
  'Место рождения': 'Place of birth',
  'Пол': 'Gender',
  'Мужской': 'Male',
  'Женский': 'Female',
  'Другое': 'Other',
  'Семейное положение': 'Marital status',
  'Не указано': 'Not specified',
  'В браке': 'Married',
  'Не в браке': 'Unmarried',
  'Разведён(а)': 'Divorced',
  'Вдовец(а)': 'Widowed',
  'В терапии': 'In therapy',
  'Создать': 'Create',
  'Отмена': 'Cancel',
  'Заполните имя клиента': 'Enter the client name',
  'Клиент создан: {0}': 'Client created: {0}',
  'Шаблон не найден — использован встроенный вид': 'Template not found — built-in layout used',

  // --- Диалог новой консультации ---
  'Клиент': 'Client',
  'Введите имя клиента': 'Type the client name',
  'Выбрать клиента': 'Pick a client',
  'Клиент не найден — сначала создайте его карточку':
    'Client not found — create the client card first',
  'Дата': 'Date',
  'Время начала': 'Start time',
  'Длительность (мин)': 'Duration (min)',
  'Формат': 'Format',
  'Очно': 'In person',
  'Онлайн': 'Online',
  'Стоимость': 'Cost',
  'Например, 3500': 'For example, 3500',
  'Краткий запрос': 'Presenting request',
  'Консультация создана': 'Consultation created',
  'Краткий запрос перенесён из предыдущей консультации ({0})':
    'Presenting request carried over from the previous consultation ({0})',

  // --- Вкладка настроек ---
  'Настройки pCRM': 'pCRM settings',

  'Папки': 'Folders',
  'Практика': 'Practice',
  'Энциклопедия': 'Encyclopedia',
  'Ежедневник': 'Daily journal',
  'Клиентские файлы и записи консультаций': 'Client files and consultation notes',
  'Справочные материалы по методам и подходам': 'Reference notes on methods and approaches',
  'Заметки дня и расписание': 'Daily notes and schedule',

  'Шаблоны': 'Templates',
  'Шаблон клиента': 'Client template',
  'Файл шаблона для новых клиентов': 'Template file for new clients',
  'Шаблон консультации': 'Consultation template',
  'Файл шаблона для новых консультаций': 'Template file for new consultations',

  'Главная страница': 'Home page',
  'Файл главной страницы': 'Home page file',
  'Заметка, открываемая при запуске и при отсутствии вкладок':
    'Note opened at startup and when no tabs are open',
  'Выбрать файл': 'Choose file',
  'При запуске': 'At startup',
  'Открывать главную страницу при запуске Obsidian': 'Open the home page when Obsidian starts',
  'Когда нет открытых вкладок': 'When no tabs are open',
  'Открывать главную страницу, когда закрыта последняя вкладка':
    'Open the home page when the last tab is closed',

  'Синхронизация': 'Synchronization',
  'Сервер': 'Server',
  'Адрес сервера, например https://cloud.example.com': 'Server address, e.g. https://cloud.example.com',
  'Имя пользователя': 'Username',
  'Логин Nextcloud': 'Nextcloud login',
  'Пароль приложения': 'App password',
  'Пароль учётной записи или пароль приложения Nextcloud': 'Account or Nextcloud app password',
  'Папка на сервере': 'Folder on server',
  'Имя папки в хранилище Nextcloud': 'Folder name in Nextcloud storage',
  'Тест соединения': 'Test connection',
  'Проверить доступность сервера и авторизацию': 'Check server availability and authentication',
  'Интервал проверки, мин': 'Check interval, min',
  'Как часто проверять изменения (1–60)': 'How often to check for changes (1–60)',
  'Автосинхронизация': 'Auto-sync',
  'Синхронизировать автоматически по интервалу и при изменениях': 'Sync automatically by interval and on changes',
  'Сброс журнала синхронизации': 'Reset sync journal',
  'Выгрузить все файлы заново при следующей синхронизации': 'Re-upload all files on the next sync',
  'Сбросить': 'Reset',

  // --- Двусторонняя синхронизация ---
  'Двусторонняя синхронизация': 'Two-way sync',
  'Скачивать изменения с сервера, а не только выгружать': 'Download changes from the server, not just upload',
  'Синхронизировать удаления': 'Sync deletions',
  'Удалять файлы, удалённые на другом устройстве': 'Delete files removed on another device',
  'локальная': 'local',
  'серверная': 'server',
  'Скачано: {0}': 'Downloaded: {0}',
  'Выгружено: {0}': 'Uploaded: {0}',
  'Конфликтов: {0}': 'Conflicts: {0}',
  'Удалено: {0}': 'Deleted: {0}',

  // --- Шаблоны: кнопка создания ---
  'Создать файлы шаблонов': 'Create template files',
  'Создать шаблоны': 'Create templates',
  'Записать шаблоны в указанные файлы, существующие не изменяются':
    'Write templates to the configured paths; existing files are not changed',
  'Создано шаблонов: {0}': 'Templates created: {0}',
  'Файлы шаблонов уже существуют': 'Template files already exist',

  // --- Статусы и уведомления ---
  'Статус: {0}': 'Status: {0}',
  'Не настроено': 'Not configured',
  'Готово': 'Ready',
  'Ошибка': 'Error',
  'Синхронизация…': 'Syncing…',
  'Не удалось создать структуру папок': 'Failed to create folder structure',
  'Заполните сервер, имя пользователя и пароль': 'Fill in server, username and password',
  'Соединение установлено': 'Connection established',
  'Папка «{0}» на сервере не найдена — будет создана при первой синхронизации':
    'Folder "{0}" not found on server — it will be created on first sync',
  'Ошибка авторизации (401) — проверьте имя пользователя и пароль':
    'Authentication error (401) — check username and password',
  'Сервер ответил кодом {0}': 'Server responded with code {0}',
  'Не удалось подключиться — проверьте адрес сервера и сеть':
    'Could not connect — check server address and network',
  'Синхронизация выполнена': 'Sync completed',
  'Загружено файлов: {0}': 'Files uploaded: {0}',
  'Синхронизация не выполнена — проверьте соединение': 'Sync failed — check connection',

  // --- О проекте ---
  'О проекте': 'About',
  'pCRM — CRM для психолога внутри Obsidian': 'pCRM — a CRM for a psychologist inside Obsidian',
  'Текущая версия: {0}': 'Current version: {0}',
};

let locale = 'ru';
try {
  const nav = (navigator as { language?: string }).language || '';
  if (nav && !nav.toLowerCase().startsWith('ru')) locale = 'en';
} catch (e) {
  locale = 'ru';
}

/** Перевод строки по ключу. Ключ — русская формулировка. */
export function t(key: string, ...vars: Array<string | number>): string {
  const dict = locale === 'en' ? en : null;
  let s = dict && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
  vars.forEach((v, i) => {
    s = s.split('{' + i + '}').join(String(v));
  });
  return s;
}
