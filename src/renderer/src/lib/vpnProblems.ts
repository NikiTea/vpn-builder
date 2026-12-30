import type { BuilderState, ProxyStatus } from '../../../shared/types';
import { stripAnsi } from './errorHints';

export type VpnProblemAction =
  | 'countries'
  | 'auto-node'
  | 'security'
  | 'proxy-mode'
  | 'profile-setup'
  | 'retry-rules'
  | 'retry-check'
  | 'open-logs';

export interface VpnProblemDefinition {
  id: string;
  severity: 'err' | 'warn';
  title: string;
  summary: string;
  description: string;
  fixes: string[];
  action?: VpnProblemAction;
  actionLabel?: string;
}

export interface DiagnoseProblemInput {
  error?: string;
  failedStage?: 'ping' | 'download' | 'upload';
  bytesDownloaded?: number;
  bytesUploaded?: number;
  recentLogs?: string[];
  state?: BuilderState | null;
  status?: ProxyStatus | null;
  locale?: 'ru' | 'en';
}

const PROBLEMS_RU: Record<string, VpnProblemDefinition> = {
  'dpi-stall-wsarecv': {
    id: 'dpi-stall-wsarecv',
    severity: 'err',
    title: 'DPI / провайдер обрывает передачу после ~16 КБ (таймаут чтения wsarecv)',
    summary: 'Соединение с узлом открывается, но при передаче данных (1 МБ) пакеты перестают приходить.',
    description:
      'TCP и TLS рукопожатие с сервером Gcore проходят, но после первых ~16 КБ провайдерский ТСПУ/DPI или перегруженный узел Gcore начинает молча отбрасывать пакеты. Из-за этого браузер висит 15–20 секунд и получает ошибку wsarecv / таймаут чтения.',
    fixes: [
      'Смените страну/узел Gcore в разделе «Подключение» (попробуйте Польшу, Нидерланды или другой IP Германии).',
      'Переключите «TLS Fragment» в «Защита → Дополнительно» (попробуйте режимы «Фрагментация записей» / «Фрагментация ClientHello» или отключите, если было включено).',
      'Попробуйте сменить отпечаток uTLS (chrome → firefox или safari).',
      'Если проблема только на одном IP — переключите выбор сервера на «Авто» или удалите зависающий IP.',
    ],
    action: 'countries',
    actionLabel: 'Выбрать другой сервер',
  },
  'upload-blocked-asymmetric': {
    id: 'upload-blocked-asymmetric',
    severity: 'err',
    title: 'Скачивание 1 МБ прошло, но отправка 1 МБ обратно оборвалась',
    summary: 'Входящий трафик через VPN идёт, а исходящий поток блокируется или обрывается.',
    description:
      'Такое бывает при асимметричной фильтрации DPI, несоответствии MTU или когда защита Gcore WAAP / антибот обрывает крупные WebSocket-запросы на отправку.',
    fixes: [
      'Проверьте в панели Gcore, что защита WAAP полностью отключена (Security → WAAP → Domains → Status: Disabled).',
      'Смените IP-адрес узла Gcore на другой в настройках «Подключение».',
      'В «Защита → Дополнительно» переключите TLS Fragment («Выкл» ↔ «Фрагментация записей»).',
    ],
    action: 'security',
    actionLabel: 'Настройки защиты',
  },
  'gcore-waap-403': {
    id: 'gcore-waap-403',
    severity: 'err',
    title: 'Gcore WAAP или Cloudflare отклонил подключение (HTTP 403)',
    summary: 'Сервер вернул 403 Forbidden вместо открытия WebSocket-туннеля.',
    description:
      'Антибот-защита Gcore WAAP или правила безопасности Cloudflare приняли VPN-трафик за бота и заблокировали WebSocket-соединение.',
    fixes: [
      'Откройте панель Gcore → Security → WAAP → Domains и переведите статус вашего домена в Disabled.',
      'Проверьте в настройках ресурса Gcore CDN: Origin pull protocol = HTTPS, WebSockets = ON, Change Host header = <ваш-проект>.pages.dev.',
      'Подождите 1–2 минуты после сохранения настроек Gcore и повторите подключение.',
    ],
    action: 'profile-setup',
    actionLabel: 'Проверить профиль',
  },
  'gcore-vhost-502-503': {
    id: 'gcore-vhost-502-503',
    severity: 'err',
    title: 'Ошибка маршрутизации Gcore CDN / Origin (HTTP 502 / 503)',
    summary: 'Узел Gcore не смог связаться с вашим Cloudflare Pages воркером.',
    description:
      'Код 502/503 (в том числе «503 Default Vhost») означает, что выбранный IP Gcore не знает ваш домен, либо в Gcore неверно указан Origin / заголовок Host, либо воркер на Cloudflare Pages временно недоступен.',
    fixes: [
      'Выберите другой IP-адрес Gcore в разделе «Подключение» (некоторые edge-IP возвращают 503 Default Vhost).',
      'В настройках Gcore CDN проверьте: Origin pull protocol = HTTPS, Change Host header = <проект>.pages.dev, WebSockets = ON.',
      'Убедитесь, что проект в Cloudflare Pages задеплоен и открывается без ошибки.',
    ],
    action: 'countries',
    actionLabel: 'Сменить сервер',
  },
  'vless-eof-reset': {
    id: 'vless-eof-reset',
    severity: 'err',
    title: 'Узел Gcore резко разорвал туннель (EOF / Connection Reset)',
    summary: 'Удалённый сервер или провайдер принудительно закрыл соединение сразу после старта.',
    description:
      'Ошибки EOF и ECONNRESET возникают, когда DPI сбрасывает TCP-сессию пакетом RST, либо когда включённый TLS Fragment несовместим с текущим узлом/провайдером, либо в Gcore включён WAAP.',
    fixes: [
      'В «Защита → Дополнительно» переключите «TLS Fragment» (если был включён — выключите; если был выключен — попробуйте «Фрагментация записей»).',
      'Убедитесь, что в Gcore отключён WAAP и включены WebSockets.',
      'Выберите другой сервер Gcore или переключитесь на «Авто».',
    ],
    action: 'security',
    actionLabel: 'Настройки защиты',
  },
  'dns-doh-x509': {
    id: 'dns-doh-x509',
    severity: 'err',
    title: 'Ошибка TLS-сертификата DNS-сервера (DoH x509)',
    summary: 'sing-box не смог подтвердить сертификат защищённого DNS (DoH).',
    description:
      'Запрос к DNS-over-HTTPS (1.1.1.1 / 9.9.9.9 / 94.140.14.14) получил сертификат с несовпадающим именем или просроченной датой (часто при подмене трафика антивирусом или сбитом времени на ПК).',
    fixes: [
      'Смените DNS-провайдер в «Защита → Дополнительно» (Cloudflare / Quad9 / AdGuard).',
      'Проверьте системную дату и время Windows — включите автосинхронизацию.',
      'Отключите HTTPS-сканирование трафика в антивирусе для sing-box.exe.',
    ],
    action: 'security',
    actionLabel: 'Настройки DNS',
  },
  'dns-exchange-failed': {
    id: 'dns-exchange-failed',
    severity: 'err',
    title: 'DNS-запросы не проходят через VPN (dns: exchange failed)',
    summary: 'Домены не преобразуются в IP-адреса внутри VPN-туннеля.',
    description:
      'Туннель запущен, но DoH-запросы к внешнему DNS не получают ответа — либо активный узел Gcore не пропускает трафик, либо выбранный DoH-провайдер недоступен с этого узла.',
    fixes: [
      'Смените сервер Gcore в разделе «Подключение» или переключитесь на «Авто».',
      'Попробуйте другой DNS в «Защита → Дополнительно» (Cloudflare → Quad9 или AdGuard).',
      'Попробуйте отключить TLS Fragment, если он включён.',
    ],
    action: 'countries',
    actionLabel: 'Выбрать другой сервер',
  },
  'tls-handshake-failed': {
    id: 'tls-handshake-failed',
    severity: 'err',
    title: 'Ошибка TLS-рукопожатия или SNI-сертификата',
    summary: 'Не удалось установить шифрованное TLS-соединение с доменом Gcore.',
    description:
      'Возможные причины: для вашего домена Gcore ещё не выпустился SSL-сертификат, в профиле указан неверный домен, провайдер блокирует TLS по SNI, либо включён строгий TLS 1.3 на узле без его поддержки.',
    fixes: [
      'Проверьте статус SSL-сертификата вашего ресурса в панели Gcore (должен быть Active).',
      'В «Защита → Дополнительно» попробуйте включить TLS Fragment или временно выключить «Строгий TLS 1.3».',
      'Проверьте правильность домена Gcore в настройках профиля.',
    ],
    action: 'security',
    actionLabel: 'Настройки TLS',
  },
  'node-unreachable-timeout': {
    id: 'node-unreachable-timeout',
    severity: 'err',
    title: 'Выбранный сервер Gcore не отвечает (таймаут подключения)',
    summary: 'Не удалось подключиться к IP-адресу узла Gcore по порту 443.',
    description:
      'IP-адрес узла Gcore заблокирован вашим провайдером, временно недоступен или фильтруется фаерволом/роутером.',
    fixes: [
      'Переключите выбор страны/сервера на «Авто» или выберите другой регион в «Подключение».',
      'Проверьте, работает ли обычный интернет без VPN.',
      'Проверьте, не блокирует ли Windows Firewall или антивирус исходящие соединения sing-box.exe.',
    ],
    action: 'countries',
    actionLabel: 'Открыть выбор стран',
  },
  'pinned-node-dead': {
    id: 'pinned-node-dead',
    severity: 'warn',
    title: 'Закреплённый вручную сервер перестал отвечать',
    summary: 'Профиль привязан к одному конкретному узлу, и он сейчас не пропускает трафик.',
    description:
      'Поскольку выбран ручной сервер вместо «Авто», приложение не может автоматически переключиться на резервные рабочие узлы из вашего списка.',
    fixes: [
      'Нажмите «Перейти на автовыбор», чтобы VPN сам выбрал самый быстрый рабочий сервер.',
      'Либо выберите вручную другую страну в «Подключение».',
    ],
    action: 'auto-node',
    actionLabel: 'Перейти на автовыбор',
  },
  'no-nodes-configured': {
    id: 'no-nodes-configured',
    severity: 'err',
    title: 'В профиле нет ни одного сервера Gcore',
    summary: 'Список IP-адресов узлов пуст — VPN некуда направлять трафик.',
    description: 'Все узлы были удалены из профиля или список ещё не загружен.',
    fixes: [
      'Откройте раздел «Подключение» и загрузите стандартный список стран или добавьте рабочий Clean IP.',
    ],
    action: 'countries',
    actionLabel: 'Открыть выбор стран',
  },
  'worker-uuid-mismatch': {
    id: 'worker-uuid-mismatch',
    severity: 'err',
    title: 'Несовпадение ключей (UUID / путь) с воркером Cloudflare',
    summary: 'Воркер на Cloudflare Pages отклонил учётные данные профиля.',
    description:
      'Ключ UUID или секретный путь на компьютере отличается от задеплоенного в Cloudflare Pages (например, после ротации ключей без повторного деплоя или ручной правки воркера).',
    fixes: [
      'Откройте настройки профиля («Мои VPN → Изменить настройку») и повторно задеплойте BPB Worker на Шаге 2.',
      'Убедитесь, что проект в Cloudflare Pages не удалён и не заблокирован.',
    ],
    action: 'profile-setup',
    actionLabel: 'Проверить настройку профиля',
  },
  'tun-permission-denied': {
    id: 'tun-permission-denied',
    severity: 'err',
    title: 'Нет прав администратора для режима TUN',
    summary: 'Windows не дала создать виртуальный сетевой интерфейс vpnb-tun.',
    description:
      'Режим TUN перехватывает трафик всех программ и игр на уровне сетевого адаптера Windows, поэтому требует подтверждения UAC.',
    fixes: [
      'Переключитесь на режим «Системный прокси» — он работает без прав администратора для браузера и большинства программ.',
      'Либо подтвердите запрос прав администратора (UAC) при включении режима TUN.',
    ],
    action: 'proxy-mode',
    actionLabel: 'Выбрать прокси',
  },
  'port-busy-conflict': {
    id: 'port-busy-conflict',
    severity: 'err',
    title: 'Конфликт локального порта или другого VPN-клиента',
    summary: 'Другой процесс (sing-box, Hiddify, Nekoray, v2rayN) уже занимает порт или прокси.',
    description:
      'Если на компьютере одновременно запущен другой VPN или остался зависший процесс sing-box.exe от старой версии, трафик может уходить в мёртвый порт.',
    fixes: [
      'Закройте другие VPN-клиенты (Hiddify, Nekoray, v2rayN, AmneziaVPN) и проверьте Диспетчер задач на лишний sing-box.exe.',
      'Повторите включение VPN.',
    ],
    action: 'open-logs',
    actionLabel: 'Открыть логи',
  },
  'system-proxy-conflict': {
    id: 'system-proxy-conflict',
    severity: 'err',
    title: 'Конфликт системного прокси Windows или антивируса',
    summary: 'Локальный прокси 127.0.0.1 перехвачен или заблокирован системой.',
    description:
      'Антивирус с HTTPS-фильтрацией, корпоративный PAC-скрипт или другой VPN-клиент перезаписали параметры системного прокси Windows.',
    fixes: [
      'Отключите сторонние прокси/расширения в браузере (FoxyProxy, Browsec и т.д.).',
      'Добавьте папку приложения и sing-box.exe в исключения антивируса.',
      'Попробуйте переключиться на режим TUN.',
    ],
    action: 'security',
    actionLabel: 'Проверить настройки',
  },
  'system-clock-skew': {
    id: 'system-clock-skew',
    severity: 'err',
    title: 'Сбито системное время на компьютере',
    summary: 'TLS-сертификаты отклоняются из-за неверной даты или времени Windows.',
    description:
      'Если часы на компьютере отстают или спешат более чем на пару минут, проверка TLS-сертификатов и WebSocket-соединений завершается ошибкой.',
    fixes: [
      'Откройте «Параметры Windows → Время и язык → Дата и время» и нажмите «Синхронизировать».',
      'После синхронизации времени снова включите VPN.',
    ],
    action: 'retry-check',
    actionLabel: 'Проверить ещё раз',
  },
  'offline-no-internet': {
    id: 'offline-no-internet',
    severity: 'err',
    title: 'Нет базового доступа к интернету',
    summary: 'Компьютер не подключён к сети или роутер не имеет выхода в интернет.',
    description: 'VPN не может подключиться к серверу Gcore, пока отсутствует обычное интернет-соединение.',
    fixes: [
      'Проверьте подключение Wi-Fi или сетевого кабеля.',
      'Убедитесь, что обычные сайты открываются при выключенном VPN.',
    ],
    action: 'retry-check',
    actionLabel: 'Повторить',
  },
  'chain-proxy-failed': {
    id: 'chain-proxy-failed',
    severity: 'err',
    title: 'Ошибка цепочки прокси (Chain Proxy)',
    summary: 'Дополнительный прокси второго уровня не ответил или отклонил авторизацию.',
    description:
      'В разделе «Защита → Дополнительно» указан Chain Proxy (SOCKS5/HTTP), через который направляется весь трафик после Gcore, но он недоступен.',
    fixes: [
      'Откройте «Защита → Дополнительно» и очистите поле «Цепочка прокси» или проверьте логин/пароль и порт.',
    ],
    action: 'security',
    actionLabel: 'Открыть «Защита»',
  },
  'gcore-websocket-disabled': {
    id: 'gcore-websocket-disabled',
    severity: 'err',
    title: 'WebSockets отключены в Gcore или неверный путь воркера',
    summary: 'Узел Gcore ответил обычной HTTP-страницей вместо WebSocket-туннеля (bad handshake / HTTP 400/404).',
    description:
      'Если в настройках ресурса Gcore CDN выключена опция WebSockets или неверно указан заголовок Host / Origin, сервер отклоняет апгрейд WebSocket для VLESS.',
    fixes: [
      'Откройте панель Gcore CDN → ваш ресурс → WebSockets и убедитесь, что переключатель включён (ON).',
      'Проверьте Origin pull protocol = HTTPS и Change Host header = <ваш-проект>.pages.dev.',
      'Если меняли секретный путь — повторно задеплойте воркер на Шаге 2 мастера.',
    ],
    action: 'profile-setup',
    actionLabel: 'Проверить профиль',
  },
  'antivirus-singbox-blocked': {
    id: 'antivirus-singbox-blocked',
    severity: 'err',
    title: 'Антивирус или Windows Defender заблокировал sing-box.exe',
    summary: 'Система не позволила запустить встроенный движок VPN (файл удалён или заблокирован).',
    description:
      'Windows Defender и некоторые антивирусы иногда ложно срабатывают на sing-box.exe (инструмент маршрутизации трафика) и помещают его в карантин.',
    fixes: [
      'Откройте «Безопасность Windows → Защита от вирусов и угроз → Журнал защиты» и восстановите sing-box.exe из карантина.',
      'Добавьте папку приложения в исключения антивируса.',
      'Если файл уже удалён — переустановите приложение поверх текущей папки (настройки сохранятся).',
    ],
    action: 'open-logs',
    actionLabel: 'Открыть логи',
  },
  'kill-switch-firewall-failed': {
    id: 'kill-switch-firewall-failed',
    severity: 'err',
    title: 'Не удалось применить правила Kill Switch в фаерволе',
    summary: 'Windows Firewall (netsh advfirewall) отклонил добавление правил блокировки утечек.',
    description:
      'Для системного Kill Switch требуются права администратора и работающая служба Брандмауэра Windows (или отсутствие стороннего фаервола, блокирующего netsh).',
    fixes: [
      'Нажмите «Исправить автоматически», чтобы временно отключить Kill Switch и подключить VPN.',
      'Либо проверьте, что служба «Брандмауэр Защитника Windows» запущена и подтвердите запрос UAC.',
    ],
    action: 'security',
    actionLabel: 'Настройки защиты',
  },
  'tun-adapter-failed': {
    id: 'tun-adapter-failed',
    severity: 'err',
    title: 'Сбой виртуального адаптера TUN (wintun / vpnb-tun)',
    summary: 'Не удалось создать или удержать сетевой интерфейс TUN в Windows.',
    description:
      'Драйвер Wintun может конфликтовать с другим VPN-клиентом, антивирусом или виртуальным коммутатором Windows.',
    fixes: [
      'Нажмите «Исправить автоматически», чтобы переключиться на надёжный режим «Системный прокси» (не требует драйвера TUN).',
      'Если нужен именно TUN — закройте другие VPN-клиенты и проверьте, нет ли зависшего адаптера vpnb-tun в «Сетевых подключениях».',
    ],
    action: 'proxy-mode',
    actionLabel: 'Выбрать прокси',
  },
  'unknown-transfer-failed': {
    id: 'unknown-transfer-failed',
    severity: 'err',
    title: 'Трафик 1 МБ через VPN не прошёл — VPN отключён',
    summary: 'Процесс VPN запустился, но реальная передача 1 МБ туда и обратно не завершилась.',
    description:
      'Чтобы вы не остались без интернета с включённым прокси, приложение автоматически отключило VPN. Чаще всего причина — недоступный IP Gcore, DPI-фильтрация провайдера или включённый WAAP в Gcore.',
    fixes: [
      'Смените страну/узел Gcore в разделе «Подключение».',
      'Откройте «Подробнее» и посмотрите последние строки лога sing-box — там указана точная сетевая ошибка.',
      'Проверьте в Gcore: WAAP = Disabled, WebSockets = ON, Origin pull = HTTPS.',
      'Попробуйте переключить «TLS Fragment» в «Защита → Дополнительно».',
    ],
    action: 'countries',
    actionLabel: 'Выбрать другой сервер',
  },
};

const PROBLEMS_EN: Record<string, VpnProblemDefinition> = {
  'dpi-stall-wsarecv': {
    id: 'dpi-stall-wsarecv',
    severity: 'err',
    title: 'ISP DPI stalls transfer after ~16 KB (wsarecv read timeout)',
    summary: 'Connection to the node opens, but 1 MB data transfer stalls and stops receiving packets.',
    description:
      'TCP and TLS handshake with Gcore succeed, then ISP DPI or a throttled Gcore IP silently drops packets after ~16 KB, causing 15–20s hangs and wsarecv timeouts.',
    fixes: [
      'Switch to another Gcore country/IP in Connection settings.',
      'Toggle TLS Fragment in Protection → Advanced (try Record Fragment, ClientHello Fragment, or Off).',
      'Try switching the uTLS fingerprint (chrome → firefox or safari).',
      'Switch server selection to Auto if pinned to a single IP.',
    ],
    action: 'countries',
    actionLabel: 'Choose another server',
  },
  'upload-blocked-asymmetric': {
    id: 'upload-blocked-asymmetric',
    severity: 'err',
    title: '1 MB download succeeded, but 1 MB upload failed',
    summary: 'Inbound VPN traffic works, while outbound data transfer is dropped.',
    description:
      'Usually caused by asymmetric DPI filtering, MTU mismatch, or Gcore WAAP inspecting larger WebSocket uploads.',
    fixes: [
      'Disable WAAP in Gcore dashboard (Security → WAAP → Domains → Status: Disabled).',
      'Switch to another Gcore IP in Connection settings.',
      'Toggle TLS Fragment in Protection → Advanced.',
    ],
    action: 'security',
    actionLabel: 'Protection settings',
  },
  'gcore-waap-403': {
    id: 'gcore-waap-403',
    severity: 'err',
    title: 'Gcore WAAP or Cloudflare blocked the connection (HTTP 403)',
    summary: 'Server returned 403 Forbidden instead of upgrading to WebSocket.',
    description:
      'Gcore WAAP anti-bot or Cloudflare WAF rejected the VPN WebSocket handshake.',
    fixes: [
      'Open Gcore → Security → WAAP → Domains and set your domain status to Disabled.',
      'Verify Gcore CDN settings: Origin pull protocol = HTTPS, WebSockets = ON, Change Host header = <project>.pages.dev.',
      'Wait 1–2 minutes and reconnect.',
    ],
    action: 'profile-setup',
    actionLabel: 'Check profile',
  },
  'gcore-vhost-502-503': {
    id: 'gcore-vhost-502-503',
    severity: 'err',
    title: 'Gcore CDN / Origin routing error (HTTP 502 / 503)',
    summary: 'Gcore node could not reach your Cloudflare Pages worker.',
    description:
      'HTTP 502/503 (including 503 Default Vhost) means the Gcore IP does not serve your domain, Origin/Host header is misconfigured, or Pages worker is down.',
    fixes: [
      'Select another Gcore IP in Connection settings.',
      'Verify Gcore CDN: Origin pull = HTTPS, Change Host = <project>.pages.dev, WebSockets = ON.',
      'Confirm your Cloudflare Pages project is active.',
    ],
    action: 'countries',
    actionLabel: 'Switch server',
  },
  'vless-eof-reset': {
    id: 'vless-eof-reset',
    severity: 'err',
    title: 'Gcore node reset the tunnel (EOF / Connection Reset)',
    summary: 'The remote node or ISP forcibly closed the tunnel stream.',
    description:
      'EOF / ECONNRESET happens when ISP injects TCP RST, TLS Fragment conflicts with the node, or Gcore WAAP is enabled.',
    fixes: [
      'Toggle TLS Fragment in Protection → Advanced.',
      'Ensure Gcore WAAP is Disabled and WebSockets are ON.',
      'Switch to another Gcore IP or Auto selection.',
    ],
    action: 'security',
    actionLabel: 'Protection settings',
  },
  'dns-doh-x509': {
    id: 'dns-doh-x509',
    severity: 'err',
    title: 'DoH DNS TLS certificate error (x509)',
    summary: 'sing-box could not validate the DNS-over-HTTPS certificate.',
    description:
      'The DoH server certificate failed validation due to antivirus HTTPS interception, system clock skew, or upstream mismatch.',
    fixes: [
      'Switch DNS provider in Protection → Advanced (Cloudflare / Quad9 / AdGuard).',
      'Sync your OS date and time.',
      'Exclude sing-box.exe from antivirus HTTPS scanning.',
    ],
    action: 'security',
    actionLabel: 'DNS settings',
  },
  'dns-exchange-failed': {
    id: 'dns-exchange-failed',
    severity: 'err',
    title: 'DNS queries failed inside VPN (dns: exchange failed)',
    summary: 'Domain names cannot be resolved through the tunnel.',
    description:
      'DoH queries over the tunnel timed out because the active Gcore node dropped traffic or the DNS upstream is unreachable.',
    fixes: [
      'Switch Gcore server or select Auto in Connection settings.',
      'Try another DNS upstream in Protection → Advanced.',
      'Try turning off TLS Fragment if enabled.',
    ],
    action: 'countries',
    actionLabel: 'Choose another server',
  },
  'tls-handshake-failed': {
    id: 'tls-handshake-failed',
    severity: 'err',
    title: 'TLS handshake or SNI certificate error',
    summary: 'Could not establish a TLS connection with your Gcore domain.',
    description:
      'SSL certificate for the Gcore domain may not be active yet, the domain is wrong, or ISP blocks TLS SNI on this IP.',
    fixes: [
      'Check SSL certificate status in Gcore dashboard.',
      'Try enabling TLS Fragment or disabling Strict TLS 1.3 in Protection → Advanced.',
      'Verify the Gcore domain in profile settings.',
    ],
    action: 'security',
    actionLabel: 'TLS settings',
  },
  'node-unreachable-timeout': {
    id: 'node-unreachable-timeout',
    severity: 'err',
    title: 'Gcore server did not respond (connection timeout)',
    summary: 'Could not reach the selected Gcore IP on port 443.',
    description: 'The Gcore IP is blocked by your ISP, down, or filtered by a firewall.',
    fixes: [
      'Switch to Auto or choose another country in Connection settings.',
      'Verify regular internet works with VPN off.',
      'Allow sing-box.exe through Windows Firewall / antivirus.',
    ],
    action: 'countries',
    actionLabel: 'Open country list',
  },
  'pinned-node-dead': {
    id: 'pinned-node-dead',
    severity: 'warn',
    title: 'Manually pinned server is not responding',
    summary: 'Your profile is locked to a single node that stopped passing traffic.',
    description: 'Because a specific node is pinned instead of Auto, automatic failover to backup nodes is bypassed.',
    fixes: ['Click "Switch to auto" so VPN automatically picks a working node.'],
    action: 'auto-node',
    actionLabel: 'Switch to auto',
  },
  'no-nodes-configured': {
    id: 'no-nodes-configured',
    severity: 'err',
    title: 'No Gcore servers configured in profile',
    summary: 'Node list is empty.',
    description: 'There are no Gcore IPs configured for this profile.',
    fixes: ['Open Connection settings and load the default countries or add a Clean IP.'],
    action: 'countries',
    actionLabel: 'Open country list',
  },
  'worker-uuid-mismatch': {
    id: 'worker-uuid-mismatch',
    severity: 'err',
    title: 'UUID / path mismatch with Cloudflare Worker',
    summary: 'Cloudflare Pages worker rejected the profile credentials.',
    description: 'Local UUID or secure path does not match the deployed BPB Worker.',
    fixes: ['Redeploy the BPB Worker from Step 2 in profile settings.'],
    action: 'profile-setup',
    actionLabel: 'Check profile setup',
  },
  'tun-permission-denied': {
    id: 'tun-permission-denied',
    severity: 'err',
    title: 'Administrator permission required for TUN mode',
    summary: 'Windows denied creating the vpnb-tun virtual adapter.',
    description: 'TUN mode routes all system apps and requires UAC elevation on Windows.',
    fixes: ['Switch to System Proxy (no admin rights needed) or approve the UAC prompt.'],
    action: 'proxy-mode',
    actionLabel: 'Choose proxy',
  },
  'port-busy-conflict': {
    id: 'port-busy-conflict',
    severity: 'err',
    title: 'Local port or third-party VPN conflict',
    summary: 'Another VPN client or stray sing-box.exe process is occupying the port.',
    description: 'Running multiple VPN clients simultaneously causes port and proxy conflicts.',
    fixes: ['Close other VPN apps and stray sing-box.exe processes, then reconnect.'],
    action: 'open-logs',
    actionLabel: 'Open logs',
  },
  'system-proxy-conflict': {
    id: 'system-proxy-conflict',
    severity: 'err',
    title: 'Windows system proxy or antivirus conflict',
    summary: 'Local 127.0.0.1 proxy traffic was intercepted or blocked.',
    description: 'Antivirus HTTPS scanning, browser proxy extensions, or corporate PAC scripts interfered with local proxy.',
    fixes: [
      'Disable browser proxy extensions and other VPNs.',
      'Exclude sing-box.exe from antivirus HTTPS scanning, or try TUN mode.',
    ],
    action: 'security',
    actionLabel: 'Check settings',
  },
  'system-clock-skew': {
    id: 'system-clock-skew',
    severity: 'err',
    title: 'System clock is out of sync',
    summary: 'TLS certificates failed validation due to wrong OS date/time.',
    description: 'Certificates and VLESS handshakes fail when the PC clock is off by more than a couple minutes.',
    fixes: ['Enable automatic time sync in OS Date & Time settings and reconnect.'],
    action: 'retry-check',
    actionLabel: 'Retry',
  },
  'offline-no-internet': {
    id: 'offline-no-internet',
    severity: 'err',
    title: 'No base internet connection',
    summary: 'The computer is offline.',
    description: 'VPN cannot connect to Gcore without a working base internet connection.',
    fixes: ['Check Wi-Fi/Ethernet and confirm regular sites open with VPN off.'],
    action: 'retry-check',
    actionLabel: 'Retry',
  },
  'chain-proxy-failed': {
    id: 'chain-proxy-failed',
    severity: 'err',
    title: 'Chain Proxy error',
    summary: 'The configured second-hop proxy failed to respond.',
    description: 'Protection → Advanced has a Chain Proxy URL configured that is unreachable or rejected credentials.',
    fixes: ['Check or clear the Chain Proxy URL in Protection → Advanced.'],
    action: 'security',
    actionLabel: 'Open Protection',
  },
  'gcore-websocket-disabled': {
    id: 'gcore-websocket-disabled',
    severity: 'err',
    title: 'WebSockets disabled in Gcore or invalid worker path',
    summary: 'Gcore returned a plain HTTP response instead of upgrading to WebSocket (bad handshake / HTTP 400/404).',
    description:
      'When WebSockets is OFF in Gcore CDN or the Host header / Origin is misconfigured, the VLESS WebSocket upgrade is rejected.',
    fixes: [
      'In Gcore CDN → your resource → WebSockets, make sure WebSockets is turned ON.',
      'Verify Origin pull protocol = HTTPS and Change Host header = <project>.pages.dev.',
      'If you changed the secure path, redeploy the worker on Step 2.',
    ],
    action: 'profile-setup',
    actionLabel: 'Check profile setup',
  },
  'antivirus-singbox-blocked': {
    id: 'antivirus-singbox-blocked',
    severity: 'err',
    title: 'Antivirus or Windows Defender blocked sing-box.exe',
    summary: 'The OS blocked or quarantined the built-in VPN core binary.',
    description:
      'Windows Defender or third-party antivirus software sometimes falsely flags sing-box.exe and blocks execution.',
    fixes: [
      'Restore sing-box.exe from Windows Security → Protection history.',
      'Add the app folder to antivirus exclusions.',
      'If the file was deleted, reinstall the app (your profiles are preserved).',
    ],
    action: 'open-logs',
    actionLabel: 'Open logs',
  },
  'kill-switch-firewall-failed': {
    id: 'kill-switch-firewall-failed',
    severity: 'err',
    title: 'Failed to apply Kill Switch firewall rules',
    summary: 'Windows Firewall (netsh advfirewall) rejected Kill Switch rules.',
    description:
      'System Kill Switch requires administrator rights and an active Windows Defender Firewall service.',
    fixes: [
      'Click "Fix automatically" to disable Kill Switch and reconnect.',
      'Or ensure Windows Defender Firewall service is running and approve UAC.',
    ],
    action: 'security',
    actionLabel: 'Open Protection',
  },
  'tun-adapter-failed': {
    id: 'tun-adapter-failed',
    severity: 'err',
    title: 'TUN virtual adapter failed (wintun / vpnb-tun)',
    summary: 'Windows could not create or keep the TUN network interface active.',
    description:
      'The Wintun driver can conflict with other VPN clients, antivirus filters, or virtual network switches.',
    fixes: [
      'Click "Fix automatically" to switch to System Proxy mode (no TUN driver required).',
      'Close other VPN clients if you specifically need TUN mode.',
    ],
    action: 'proxy-mode',
    actionLabel: 'Choose proxy',
  },
  'unknown-transfer-failed': {
    id: 'unknown-transfer-failed',
    severity: 'err',
    title: '1 MB VPN transfer failed — VPN disconnected',
    summary: 'VPN started, but the 1 MB round-trip transfer check did not complete.',
    description:
      'VPN was automatically disconnected to restore your internet access. Common causes are a blocked Gcore IP, ISP DPI, or Gcore WAAP.',
    fixes: [
      'Switch Gcore country/IP in Connection settings.',
      'Check the sing-box logs inside Details for the exact network error.',
      'Verify Gcore WAAP is Disabled and WebSockets are ON.',
      'Toggle TLS Fragment in Protection → Advanced.',
    ],
    action: 'countries',
    actionLabel: 'Choose another server',
  },
};

export const AUTO_FIXABLE_PROBLEM_IDS = new Set<string>([
  'dpi-stall-wsarecv',
  'upload-blocked-asymmetric',
  'gcore-vhost-502-503',
  'vless-eof-reset',
  'dns-doh-x509',
  'dns-exchange-failed',
  'tls-handshake-failed',
  'node-unreachable-timeout',
  'pinned-node-dead',
  'no-nodes-configured',
  'tun-permission-denied',
  'tun-adapter-failed',
  'kill-switch-firewall-failed',
  'port-busy-conflict',
  'chain-proxy-failed',
  'system-proxy-conflict',
  'unknown-transfer-failed',
]);

export function isProblemAutoFixable(id: string): boolean {
  return AUTO_FIXABLE_PROBLEM_IDS.has(id);
}

export function getAllVpnProblems(locale: 'ru' | 'en' = 'ru'): VpnProblemDefinition[] {
  const dict = locale === 'en' ? PROBLEMS_EN : PROBLEMS_RU;
  return Object.values(dict);
}

export function getVpnProblemById(id: string, locale: 'ru' | 'en' = 'ru'): VpnProblemDefinition {
  const dict = locale === 'en' ? PROBLEMS_EN : PROBLEMS_RU;
  return dict[id] || dict['unknown-transfer-failed'];
}

export function diagnoseVpnProblem(input: DiagnoseProblemInput): VpnProblemDefinition {
  const locale = input.locale === 'en' ? 'en' : 'ru';
  const pick = (id: string) => getVpnProblemById(id, locale);
  const combinedRaw = [input.error || '', ...(input.recentLogs || [])].join('\n');
  const clean = stripAnsi(combinedRaw).toLowerCase();

  if (input.state && Array.isArray(input.state.nodes) && input.state.nodes.length === 0) {
    return pick('no-nodes-configured');
  }
  if (/список gcore ip пуст/.test(clean)) {
    return pick('no-nodes-configured');
  }

  // Exact signature matching in priority order (most specific first)
  if (/kill switch|advfirewall|netsh.*firewall|настройки фаервола/.test(clean)) {
    return pick('kill-switch-firewall-failed');
  }
  if (
    /администратор|administrator|elevation|uac|canceled by the user|отменена пользователем|1223|eperm/.test(clean)
  ) {
    return pick('tun-permission-denied');
  }
  if (/wintun|vpnb-tun|create tun|tun-процесс|tun-режим неожиданно|elevated helper/.test(clean)) {
    return pick('tun-adapter-failed');
  }
  if (/contains a virus|antivirus|антивирус|defender|spawn.*(?:enoent|eacces)|sing-box.*(?:enoent|not found|не найден)/.test(clean)) {
    return pick('antivirus-singbox-blocked');
  }
  if (/eaddrinuse|address already in use|only one usage of each socket address/.test(clean)) {
    return pick('port-busy-conflict');
  }
  if (/certificate has expired|not yet valid|clock skew/.test(clean)) {
    return pick('system-clock-skew');
  }
  if (
    /ip sans|cannot validate certificate for/.test(clean) ||
    (/dns:\s*exchange failed/.test(clean) && /x509:/.test(clean))
  ) {
    return pick('dns-doh-x509');
  }
  if (/dns:\s*exchange failed/.test(clean)) {
    return pick('dns-exchange-failed');
  }
  if (/unexpected http response status:\s*403|\b403\b|forbidden/.test(clean)) {
    return pick('gcore-waap-403');
  }
  if (/websocket:\s*bad handshake|unexpected http response status:\s*(?:200|400|404|405)/.test(clean)) {
    return pick('gcore-websocket-disabled');
  }
  if (/unexpected http response status:\s*(?:502|503|521|522|523|525|526)|default vhost|\b(?:502|503|521|522|523|525|526)\b/.test(clean)) {
    return pick('gcore-vhost-502-503');
  }
  if (/invalid user|unauthorized|\b401\b/.test(clean)) {
    return pick('worker-uuid-mismatch');
  }
  if (input.state?.chainProxyUrl && /outbound\/(?:socks|http)|chain/.test(clean)) {
    return pick('chain-proxy-failed');
  }
  if (
    /wsarecv|did not properly respond|connection download closed/.test(clean) ||
    (input.failedStage === 'download' && /timeout|таймаут|aborted|deadline|reset/.test(clean))
  ) {
    return pick('dpi-stall-wsarecv');
  }
  if (input.failedStage === 'upload') {
    return pick('upload-blocked-asymmetric');
  }
  if (/outbound\/(?:vless|trojan)[^\n]*(?:eof|reset)|econnreset|forcibly closed|wsasend/.test(clean)) {
    return pick('vless-eof-reset');
  }
  if (/tls|handshake|x509|certificate|alert internal error|record overflow/.test(clean)) {
    return pick('tls-handshake-failed');
  }
  if (/network is unreachable|no route to host|enetunreach|ehostunreach|err_internet_disconnected/.test(clean)) {
    return pick('offline-no-internet');
  }
  if (
    /127\.0\.0\.1.*econnrefused|(?:не удалось|ошибка|конфликт|перезаписан|failed|conflict|blocked).*(?:системн\S*\s+прокси|system proxy)|(?:системн\S*\s+прокси|system proxy).*(?:не удалось|ошибка|конфликт|перезаписан|заблокирован|отклон|failed|conflict|blocked|overwritten|error)/.test(
      clean
    )
  ) {
    return pick('system-proxy-conflict');
  }
  if (
    input.state &&
    input.state.selectedNodeTag &&
    input.state.selectedNodeTag !== 'auto' &&
    input.state.selectedNodeTag !== 'priority' &&
    input.state.nodes.length > 1
  ) {
    return pick('pinned-node-dead');
  }
  if (/i\/o timeout|context deadline exceeded|etimedout|timeout|таймаут|econnrefused|узлы vpn не отвечают|nodes did not respond|не отвечают/.test(clean)) {
    return pick('node-unreachable-timeout');
  }
  return pick('unknown-transfer-failed');
}
