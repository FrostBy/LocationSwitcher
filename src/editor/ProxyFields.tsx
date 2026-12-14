import { useState } from 'preact/hooks';
import { Network } from 'lucide-preact';
import type { ProxyConfig } from '../model';
import { normalizeProxy } from '../proxy/routing';
import { t } from '../i18n';

export function readProxy(data: FormData, saved?: ProxyConfig): ProxyConfig | undefined {
  const scheme = data.get('scheme');
  if (scheme !== 'http' && scheme !== 'https') return;
  const username = String(data.get('username') ?? '');
  const password = String(data.get('password') ?? '');
  const proxy = normalizeProxy({
    scheme, host: String(data.get('host')), port: Number(data.get('port')),
    ...(username || password ? { username, password } : {}),
  });
  if (saved?.hasCredentials && !username) {
    if (data.has('clear') || saved.scheme !== scheme || saved.host !== proxy.host ||
        saved.port !== proxy.port) proxy.clearCredentials = true;
    else proxy.hasCredentials = true;
  }
  return proxy;
}

export function ProxyFields({ saved }: { saved?: ProxyConfig }) {
  const [scheme, setScheme] = useState<string>(saved?.scheme ?? '');
  const [clear, setClear] = useState(false);
  return <section class="editor-section">
    <div>
      <h2><Network size={19} /> {t('Proxy', 'Прокси')}</h2>
      <p>{t('Use your own proxy for this Chrome profile. Each request follows its destination’s rules.',
        'Укажите свой прокси для этого профиля Chrome. Маршрут запроса зависит от адреса назначения.')}</p>
    </div>
    <div class="editor-controls">
      <div class="editor-fields editor-endpoint">
        <label>{t('Connection', 'Подключение')}
          <select name="scheme" value={scheme} onChange={event => setScheme(event.currentTarget.value)}>
            <option value="">{t('No proxy override', 'Не менять настройки прокси')}</option>
            <option value="https">HTTPS</option>
            <option value="http">HTTP</option>
          </select>
        </label>
        {scheme && <>
          <label>{t('Host', 'Адрес сервера')}<input required name="host" defaultValue={saved?.host} placeholder="proxy.example" /></label>
          <label>{t('Port', 'Порт')}<input required name="port" type="number" min="1" max="65535" defaultValue={saved?.port} /></label>
        </>}
      </div>
      {scheme && <>
        {scheme === 'http' && <p class="warning">{t('HTTP does not encrypt the connection to the proxy. Credentials may be exposed.',
          'HTTP не шифрует соединение с прокси. Логин и пароль могут перехватить.')}</p>}
        <p>{t('Optional credentials are encrypted locally. Saving requests permission to detect connection errors and, if needed, respond to proxy sign-in requests.',
          'Логин и пароль необязательны и хранятся на устройстве в зашифрованном виде. При сохранении расширение запросит разрешение отслеживать ошибки подключения и при необходимости входить на прокси-сервер.')}</p>
        {saved?.hasCredentials && <>
          <p>{t('Leave both fields blank to keep saved credentials. Changing the endpoint removes them.',
            'Чтобы сохранить прежние логин и пароль, оставьте оба поля пустыми. При смене сервера, порта или протокола они удалятся.')}</p>
          <label class="row"><input type="checkbox" name="clear" checked={clear}
            onChange={event => setClear(event.currentTarget.checked)} /> {t('Clear saved credentials', 'Удалить сохранённые логин и пароль')}</label>
        </>}
        <div class="editor-fields">
          <label>{t('Username', 'Логин')}<input name="username" autoComplete="off" disabled={clear} /></label>
          <label>{t('Password', 'Пароль')}<input name="password" type="password" autoComplete="new-password" disabled={clear} /></label>
        </div>
      </>}
    </div>
  </section>;
}
