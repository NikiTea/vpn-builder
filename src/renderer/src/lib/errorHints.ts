const ANSI_REGEX = /\x1b\[[0-9;]*[a-zA-Z]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_REGEX, '');
}

export function explainError(raw: string): string | null {
  const clean = stripAnsi(raw);
  const withoutSingboxPrefix = clean
    .replace(/\b(?:ERROR|WARN|INFO|DEBUG|FATAL)\[\d+\]/gi, ' ')
    .replace(/\[\d+\s+[\d.]+(?:ms|s|m)\]/gi, ' ');
  const lower = withoutSingboxPrefix.toLowerCase();

  if (lower.includes('8000077') || lower.includes('email must be') || lower.includes('email must been verified') || lower.includes('verify your email')) {
    return 'Подтвердите email в Cloudflare: откройте письмо от Cloudflare и перейдите по ссылке (баннер сверху в панели должен пропасть). Одноразовые почты (temp-mail) Cloudflare часто не подтверждает — лучше использовать Proton Mail (proton.me), Google или GitHub.';
  }
  if (lower.includes('unable to sign up at this time')) {
    return 'Сработал антиспам-блок Cloudflare. Если вы уже пробовали регистрироваться с этого IP или браузера, смените сервер VPN (или мобильный интернет) и попробуйте снова.';
  }
  if (lower.includes('9109') || lower.includes('invalid access token') || lower.includes('authentication error')) {
    return 'Сессия Cloudflare истекла или токен отозван. Вернитесь на Шаг 1 и нажмите «Переподключить Cloudflare» (OAuth).';
  }
  if (lower.includes('econnreset') || lower.includes('could not reach the cloudflare auth server') || lower.includes('fetch failed')) {
    return 'Соединение с Cloudflare оборвалось (часто из-за провайдера или DPI). Включите свой VPN или временный прокси (иконка в правом верхнем углу карточки) и повторите вход.';
  }
  if (lower.includes('wrangler login')) {
    return 'Вход в Cloudflare OAuth не завершился. Нажмите «Подключить Cloudflare» ещё раз, подтвердите доступ («Allow») в браузере и при блокировке Cloudflare включите прокси или VPN.';
  }
  if (lower.includes('вы ещё не авторизовались в cloudflare') || lower.includes('токен cloudflare не найден')) {
    return 'Токен авторизации Cloudflare не найден. Нажмите «Подключить Cloudflare» и завершите вход в открывшемся браузере.';
  }
  if ((lower.includes('outbound/vless') || lower.includes('outbound/trojan')) && (lower.includes('eof') || lower.includes('reset'))) {
    return 'Узел Gcore оборвал туннель. Проверьте, что в Gcore отключена защита WAAP (Disabled), просканируйте Clean IP и обновите воркер.';
  }
  if (/\b(403|503)\b/.test(lower)) {
    return 'Gcore или Cloudflare отклонил запрос. Убедитесь, что в Gcore отключён WAAP, включены WebSockets и настроен заголовок Host.';
  }
  if (
    lower.includes('wsarecv') ||
    lower.includes('did not properly respond') ||
    lower.includes('connection download closed')
  ) {
    return 'DPI/провайдер или узел Gcore оборвал передачу данных после ~16 КБ (таймаут чтения wsarecv). Смените сервер Gcore в «Подключение» или переключите TLS Fragment в «Защита → Дополнительно».';
  }
  if (lower.includes('outbound/direct') && (lower.includes('timeout') || lower.includes('etimedout') || lower.includes('context deadline exceeded'))) {
    return 'Прямое соединение (в обход VPN) не ответило вовремя. Сам VPN-туннель при этом работает — этот адрес или приложение идёт напрямую по правилам маршрутизации.';
  }
  if (lower.includes('context deadline exceeded') || lower.includes('etimedout') || lower.includes('timeout') || lower.includes('таймаут') || lower.includes('econnrefused')) {
    return 'Сервер не ответил вовремя. Проверьте интернет, выберите другой Clean IP или включите обход DPI (TLS Fragment).';
  }
  if (lower.includes('ip sans') || lower.includes('cannot validate certificate for') || (lower.includes('dns: exchange failed') && lower.includes('x509:'))) {
    return 'Ошибка DoH DNS (несовпадение TLS-сертификата DNS-сервера). Перезапустите VPN после обновления или смените DNS-провайдер в настройках безопасности (Cloudflare / Quad9 / AdGuard).';
  }
  if (lower.includes('dns: exchange failed')) {
    return 'DNS-запрос не прошёл через VPN-туннель (узел Gcore оборвал соединение). Проверьте, что выбран рабочий Gcore IP, либо отключите TLS Fragment в настройках безопасности.';
  }
  if (lower.includes('tls') || lower.includes('handshake') || lower.includes('certificate')) {
    return 'Ошибка TLS-рукопожатия. Проверьте домен Gcore, смените IP-адрес узла или включите TLS Fragment в настройках безопасности.';
  }
  if (lower.includes('eaddrinuse') || lower.includes('address already in use')) {
    return 'Локальный порт уже занят другим приложением. Перезапустите VPN или освободите порт.';
  }
  if (lower.includes('admin') || lower.includes('administrator') || lower.includes('elevation') || lower.includes('eperm')) {
    return 'Недостаточно прав для режима TUN. Запустите приложение от имени администратора или переключитесь на «Системный прокси».';
  }
  return null;
}
