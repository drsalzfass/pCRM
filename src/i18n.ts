/** Простейшая локализация: ключи — на русском, значения — на английском.
 *  Отсутствующий ключ возвращается как есть — русская строка. */
const DICT: Record<string, string> = {
  // Команды и лента
  'Открыть главную страницу': 'Open home page',
  'Новая консультация': 'New consultation',
  'Новый клиент': 'New client',
  'Открыть клиента': 'Open client',
  'Синхронизировать сейчас': 'Sync now',
  'Открыть календарь': 'Open calendar',
  'Календарь': 'Calendar',
  'Сегодня': 'Today',
  'Календарь отключён в настройках': 'Calendar is disabled in settings',
  'Главная': 'Home',
  'Клиенты': 'Clients',
  'Ежедневник': 'Journal',

  // Главная страница
  'Доброе утро': 'Good morning',
  'Добрый день': 'Good afternoon',
  'Добрый вечер': 'Good evening',
  'Частная практика — всё в одном месте': 'Your private practice in one place',
  'Выберите клиента': 'Choose a client',
  'Клиентов': 'Clients',
  'Консультаций за месяц': 'Consultations this month',
  'Последняя синхронизация': 'Last sync',
  'ещё не было': 'never',
  'Сначала создайте клиента': 'Create a client first',
  'Имя клиента': 'Client name',
  'Создать': 'Create',
  'Отмена': 'Cancel',
  'Такой клиент уже существует': 'This client already exists',
  'Создана консультация': 'Consultation created',

  // Синхронизация
  'Синхронизация не настроена': 'Sync is not configured',
  'Идёт синхронизация…': 'Sync in progress…',
  'Синхронизация завершена: выгружено %1, загружено %2, удалено %3': 'Sync finished: uploaded %1, downloaded %2, deleted %3',
  'Ошибка синхронизации — подробности в консоли': 'Sync failed — see console for details',

  // Шаблоны
  'Создано шаблонов: %1': 'Created templates: %1',
  'Файлы шаблонов уже существуют': 'Template files already exist',
  'Создать шаблоны': 'Create templates',


  // Вкладка настроек
  'Главная страница': 'Home page',
  'Показывать главную страницу при запуске': 'Show home page on startup',
  'Использовать календарь': 'Use calendar',
  'Боковая панель с месяцем и консультациями': 'Sidebar with month view and consultations',
  'Папки': 'Folders',
  'Практика': 'Practice',
  'Клиенты и консультации': 'Clients and consultations',
  'Энциклопедия': 'Encyclopedia',
  'Справочные материалы': 'Reference materials',
  'Заметки по дням': 'Daily notes',
  'Свободные заметки': 'Free-form notes',
  'Книги': 'Books',
  'Конспекты и выписки': 'Summaries and excerpts',
  'Обучение': 'Learning',
  'Лекции, семинары и тренинги': 'Lectures, seminars and trainings',
  '_ФАЙЛЫ': '_FILES',
  'Вложения и документы': 'Attachments and documents',
  'Шаблоны': 'Templates',
  'Создаёт файлы шаблонов «Клиент» и «Консультация»': 'Creates «Client» and «Consultation» template files',
  'Синхронизация': 'Sync',
  'Включить синхронизацию': 'Enable sync',
  'Синхронизация рабочих папок через WebDAV': 'Sync work folders via WebDAV',
  'Адрес сервера (WebDAV)': 'Server URL (WebDAV)',
  'Например: https://dav.example.com/dav/': 'e.g. https://dav.example.com/dav/',
  'Логин': 'Username',
  'Пароль': 'Password',
  'Интервал синхронизации, мин': 'Sync interval, min',
  'Как часто проверять изменения автоматически': 'How often to check for changes automatically',
  'Версия плагина': 'Plugin version',
};

export function t(s: string): string {
  return DICT[s] ?? s;
}
