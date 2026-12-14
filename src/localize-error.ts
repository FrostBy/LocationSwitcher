const messages: Record<string, string> = {
  'Configuration unavailable.': 'Не удалось прочитать настройки.',
  'Invalid address.': 'Некорректный адрес.',
  'Invalid Paranoid mode.': 'Некорректная настройка параноидального режима.',
  'Profile ID and name are required.': 'Укажите идентификатор и название профиля.',
  'Latitude must be within ±90 and longitude within ±180.': 'Широта должна быть от −90 до 90°, долгота - от −180 до 180°.',
  'Invalid built-in profile.': 'Некорректный встроенный профиль.',
  'Use a positive radius and a non-negative cache duration.': 'Радиус должен быть больше нуля. Срок хранения позиции в кеше не может быть отрицательным.',
  'Use distinct language tags.': 'Укажите языковые коды без повторов.',
  'Invalid locale.': 'Неверный код регионального формата.',
  'Use an IANA time zone.': 'Укажите часовой пояс из базы IANA.',
  'Invalid coverage mode.': 'Некорректный режим охвата сайтов.',
  'Duplicate profile ID.': 'Идентификатор профиля уже используется.',
  'Missing built-in or default profile.': 'Отсутствует встроенный профиль или профиль по умолчанию.',
  'Invalid site list.': 'Некорректный список сайтов.',
  'Non-canonical site key.': 'Адрес сайта записан в нестандартном формате.',
  'Invalid coverage state.': 'Некорректная настройка охвата сайта.',
  'Invalid assignment.': 'Профиль назначен некорректно.',
  'Enter a hostname without a scheme, port or path.': 'Введите имя хоста без протокола, порта и пути.',
  'Invalid host label.': 'В имени хоста есть недопустимая часть.',
  'Invalid wildcard or zone.': 'Неверная маска адреса или доменная зона.',
  'Missing assigned profile.': 'Назначенный профиль не найден.',
  'Unknown profile.': 'Неизвестный профиль.',
  'Select a fixed profile.': 'Выберите профиль с фиксированными координатами.',
  'Change the default or remove all assignments before deleting this profile.':
    'Перед удалением профиля смените профиль по умолчанию или отмените все назначения этого профиля.',
  'Use an HTTP or HTTPS proxy with a port from 1 to 65535.': 'Укажите HTTP- или HTTPS-прокси с портом от 1 до 65535.',
  'Enter only the proxy hostname or IP address.': 'Введите только имя хоста или IP-адрес прокси.',
  'Invalid proxy hostname.': 'Неверное имя хоста прокси.',
  'Enter both a proxy username and password.': 'Укажите и имя пользователя, и пароль для прокси.',
  'Grant proxy permissions in the profile editor.': 'Предоставьте разрешения для работы с прокси в редакторе профиля.',
  'Proxy control lost. Check Chrome permissions and other proxy controllers.':
    'Расширение потеряло управление прокси. Проверьте разрешения в Chrome и другие приложения, управляющие прокси.',
  'Chrome does not confirm a prior direct route. To preserve other routes, use a proxy for all destinations or disable proxy routing.':
    'Chrome не подтвердил, что раньше подключение было прямым. Чтобы сохранить остальные маршруты, используйте прокси для всех сайтов или отключите его.',
  'Missing encryption key.': 'Ключ шифрования не найден.',
  'Missing credentials.': 'Данные для входа не найдены.',
  'Regional settings can use each character at most 16 times, ignoring case. Remove a language or change the format or time zone.':
    'В региональных настройках каждый символ может встречаться не более 16 раз без учёта регистра. Уберите язык или измените формат либо часовой пояс.',
  'Regional settings contain an unsupported character.': 'Региональные настройки содержат недопустимый символ.',
  'Invalid noise parameters.': 'Некорректные параметры случайного смещения.',
  'Invalid displacement.': 'Не удалось рассчитать смещение координат.',
  'Displacement below coordinate precision.': 'Смещение слишком мало для заданной точности координат.',
  'Invalid protection level.': 'Некорректный уровень защиты.',
  'Position unavailable': 'Не удалось определить местоположение.',
  'Position callback required': 'Укажите функцию для получения координат.',
  'Settings changed elsewhere. Reload and retry.': 'Настройки изменились в другом окне. Обновите страницу и повторите попытку.',
  'Settings rollback failed. Review active browser rules.': 'Не удалось восстановить настройки. Проверьте действующие правила браузера.',
  'Invalid sender.': 'Недопустимый отправитель запроса.',
  'Unsupported origin.': 'Этот источник запроса не поддерживается.',
  'Invalid request.': 'Некорректный запрос.',
  'Proxy permissions denied. The profile was not saved.': 'Доступ к настройкам прокси не предоставлен. Профиль не сохранён.',
  'Could not save this profile.': 'Не удалось сохранить профиль.',
  'Enter one exact host.': 'Введите одно точное имя хоста.',
  'No matching places found.': 'Подходящих мест не найдено.',
  'Search unavailable. You can still enter coordinates.': 'Поиск недоступен. Вы можете ввести координаты вручную.',
};

export function russianError(message: string): string {
  const text = message.replace(/^(?:(?:Range|Type)?Error: )+/, '');
  if (Object.hasOwn(messages, text)) return messages[text]!;
  if (text.startsWith('Invalid site keys: ')) {
    const sites = text.slice('Invalid site keys: '.length);
    return sites ? 'Некорректные адреса сайтов: ' + sites : 'Укажите хотя бы один адрес сайта.';
  }
  if (text.startsWith('Confirm transfer of ') && text.endsWith('.')) {
    return 'Подтвердите перенос ' + text.slice('Confirm transfer of '.length, -1) + ' в другой профиль.';
  }
  return message;
}
