import type {Lang} from './product';

export const content = {
  ru:{
    title:'VPN Builder — скачать для Windows, macOS и Linux',
    description:'Свой VPN за 4 шага без кода и аренды сервера. Бесплатное приложение для Windows, macOS и Linux. Нужны аккаунты Cloudflare и Gcore и разрешение провайдеров.',
    hero:['Свой VPN','за 4 шага'],
    pitch:'Без кода, аренды сервера и платной подписки на VPN. Скачайте бесплатное приложение, пройдите настройку и подключите телефон по QR-коду в совместимом клиенте.',
    download:'Скачать VPN Builder', preview:'Посмотреть интерфейс', steps:'Как настроить', faq:'Частые вопросы', close:'Закрыть',
    dashboard:'Мой VPN с тестовыми данными. Подписка доступна, отвечает один узел из двух, через локальный прокси получен ответ.',
    tour:'Настройка за четыре шага', view:'Открыть снимок экрана', sample:'Интерфейс 1.3.3 с тестовыми данными', next:'Следующий шаг',back:'Предыдущий шаг',
    setup:[
      ['Войдите в Cloudflare','Нажмите «Подключить Cloudflare» и проверьте, какому аккаунту вы даёте доступ в браузере.'],
      ['Установите BPB','Мастер создаст проект Pages и хранилище KV в вашем аккаунте, затем развернёт BPB Worker Panel.'],
      ['Подключите Gcore','Настройте CDN по инструкции в приложении или через API Gcore. Проверьте адрес источника перед сохранением.'],
      ['Проверьте подключение','На главной выберите страну или «Авто · минимальный пинг» и подключитесь. Для телефона откройте «Устройства» и отсканируйте свой QR-код в совместимом клиенте.']
    ],
    answers:[
      ['Почему приложение бесплатное?','Исходный код опубликован под лицензией MIT. Подписка на VPN Builder не нужна. Облачные ресурсы предоставляют Cloudflare и Gcore. Их условия, тарифы и квоты определяют, можно ли использовать их бесплатно. Проверяйте разрешение до настройки.'],
      ['Что проверяет диагностика соединения в 1.4.7?','По этапам проверяются DNS, сертификат TLS на Gcore, подписка BPB, WebSocket и запрос через туннель. Для каждого этапа показан результат и предложено действие при сбое. TLS-ошибка сама по себе не доказывает конкретную причину блокировки.'],
      ['Как выбрать узел для YouTube, Discord или AI?','В раскрываемом блоке под сервером можно проверить сервис через узлы текущего пула и выбрать самый быстрый из успешно проверенных. Проверка AI оценивает сетевую доступность API OpenAI и Anthropic, а не доступность всех функций. Результат отражает состояние сети в момент проверки и не гарантирует дальнейшую работу сервиса.'],
      ['Что происходит при отказе узла?','Быстрое переключение новых соединений на резервный узел через локальный Clash API не требует перезапуска sing-box. Уже открытые соединения не обязаны переключаться. Ручной выбор имеет приоритет; главный экран и трей показывают фактический узел.'],
      ['Можно ли обновлять подписку автоматически?','Подписка содержит имя профиля и интервал обновления 12 часов. Состав проверяется до публикации; общая ссылка хранится в Cloudflare KV и может работать при выключенном ПК, пока доступен разрешённый облачный ресурс. После изменения общего пула опубликуйте его повторно. Клиент должен поддерживать автообновление подписок.'],
      ['Где находятся правила и активные соединения?','В существующих разделах доступны статус правил, правила для отдельных сайтов и экран соединений. Охват трафика зависит от режима и правил маршрутизации. Галерея показывает интерфейс 1.3.3 с демонстрационными данными, а не новые экраны 1.4.7.'],
      ['Весь трафик идёт через VPN?','Системный прокси работает только с программами, которые учитывают его настройки. DNS, UDP и отдельные приложения могут обращаться к сети напрямую. В режиме TUN охват зависит от правил маршрутизации и исключений.'],
      ['Как выдать доступ на время?','Для одного профиля создайте гостевой QR-код, выберите один сервер и срок от 10 минут до 30 дней. Доступ можно отозвать досрочно. Личный QR-код оставьте у себя.'],
      ['Есть ли приложение для телефона?','Мастер работает на компьютере. На телефоне импортируйте подписку в совместимый клиент. В QR-коде есть секретная ссылка. Не публикуйте её и не прикладывайте к отчётам об ошибках.'],
      ['Как переключаться между аккаунтами?','В разделе «Мои VPN» выберите «+ Создать ещё VPN». Для каждого профиля сохраняются отдельные настройки и данные входа. На вкладке «Общий VPN» можно объединить несколько профилей в общий пул.'],
      ['Как проверить загруженный файл?','В окне скачивания откройте «Проверить скачанный файл» и выберите пакет. Браузер сверит SHA-256 с данными релиза на устройстве. Для ручной сверки раскройте SHA-256 под нужной сборкой. В PowerShell используйте Get-FileHash, в macOS — shasum -a 256, в Linux — sha256sum. Совпадение хеша не заменяет цифровую подпись.'],
    ],
    choose:'Выберите сборку', system:'Операционная система', format:'Формат пакета', get:'Скачать',checksum:'Скопировать SHA-256',copied:'Скопировано',copyError:'Выделите значение и скопируйте вручную.',all:'Все версии на GitHub', source:'Исходный код', safety:'Безопасность', manual:'Настроить вручную', release:'Обновление',skip:'К содержимому',
    osHelp:{
      Windows:'Для Windows 10 и 11, x64. Portable запускается без установки.',
      macOS:'Для чипов M выбирайте Apple Silicon. Сборки не подписаны сертификатом Apple Developer.',
      Linux:'AppImage — переносимый формат. Для Ubuntu и Debian выберите deb, для Fedora — rpm, для Arch — pacman.'
    },
    disclaimer:'Бесплатное приложение с открытым кодом (MIT). Системный прокси работает только с программами, которые используют его настройки. Для TUN действуют правила маршрутизации.',
  },
  en:{
    title:'VPN Builder — download for Windows, macOS and Linux',
    description:'Create your own VPN in 4 simple steps with a free app for Windows, macOS and Linux. Requires Cloudflare and Gcore accounts and provider permission.',
    hero:['Your own VPN','in 4 steps'],
    pitch:'No coding, no server rental, and no paid VPN subscription. Download the free app, follow the prompts, then scan your QR code with a compatible phone app.',
    download:'Download VPN Builder',preview:'Preview app',steps:'Setup guide',faq:'FAQ',close:'Close',
    dashboard:'My VPN with sample data. The subscription, one of two nodes and the local proxy respond.',
    tour:'Set up in four steps',view:'View screenshot',sample:'Version 1.3.3 · Sample data · Russian UI',next:'Next step',back:'Previous step',
    setup:[
      ['Sign in to Cloudflare','After checking permission, choose “Подключить Cloudflare” (Connect Cloudflare). Check which account is active in your browser.'],
      ['Deploy BPB','Choose “Установить BPB” (Install BPB). The app creates a Pages project and KV storage in your account.'],
      ['Connect Gcore','Use “Автонастройка” (automatic setup) or “Как настроить вручную” (manual setup). Check the origin address. Keep API keys private.'],
      ['Check the connection','Choose a country or Auto on the home screen and connect. Open “Устройства” (Devices) and scan your private QR code in a compatible phone app.'],
    ],
    answers:[
      ['Why is the app free?','VPN Builder is open source under the MIT license. It has no subscription fee. Cloudflare and Gcore supply the cloud resources. Check their permission, plan terms and quotas before creating any resources.'],
      ['Does this cover all device traffic?','The default proxy only covers apps that use the system settings. Other apps, DNS and UDP may connect directly. Optional TUN coverage depends on your routing settings and exclusions.'],
      ['What does connection diagnostics check in 1.4.7?','It checks DNS, the Gcore TLS certificate, the BPB subscription, WebSocket and a request through the tunnel in stages. Each stage reports a result and suggests an action on failure. A TLS error alone does not establish a specific blocking mechanism.'],
      ['How do I select a node for YouTube, Discord or AI?','Expand the panel below the server to test the selected service through nodes in the current pool and choose the fastest successful result. AI checks measure network reachability of the OpenAI and Anthropic APIs, not availability of every feature. Results reflect conditions at the time of the check and cannot guarantee ongoing availability.'],
      ['What happens if a node fails?','Fast failover uses the local Clash API to switch new connections without restarting sing-box. Existing connections are not guaranteed to move. Manual selection takes priority, and the dashboard and tray show the actual node.'],
      ['Can subscriptions refresh automatically?','Subscriptions include the profile name and a 12-hour refresh interval. Contents are checked before publication; the shared link is stored in Cloudflare KV and can work while the PC is off, as long as the permitted cloud resource remains available. Republish after pool changes. Your client must support subscription auto-refresh.'],
      ['Where are routing rules and active connections?','Rule status, per-site rules and the connections screen are available within the existing sections. Traffic coverage depends on the selected mode and routing rules. The gallery shows the 1.3.3 interface with sample data, not the new 1.4.7 screens.'],
      ['How do I share temporary access?','For a single profile, create a guest QR code for one server. Choose a duration from 10 minutes to 30 days. You can revoke it early. Keep your personal QR code private.'],
      ['Can I use a phone?','Run the wizard on a computer. On your phone, import the subscription into a compatible client. The QR code contains a secret link. Keep it private and out of bug reports.'],
      ['How do I switch accounts?','Open “Мои VPN” and choose “+ Создать ещё VPN”. Profiles keep their own settings and login data. Use Unified VPN to group multiple profiles into a shared pool.'],
      ['How do I verify a download?','Open “Verify a downloaded file” in the download window and select your package. The browser checks SHA-256 on your device. For a manual comparison, expand SHA-256 under the build and use Get-FileHash in PowerShell, shasum -a 256 on macOS, or sha256sum on Linux. A match does not replace a digital signature.'],
    ],
    choose:'Choose a build',system:'Operating system',format:'Package format',get:'Download',checksum:'Copy SHA-256',copied:'Copied',copyError:'Select the value and copy it manually.',all:'All releases on GitHub',source:'Source code',safety:'Security',manual:'Manual setup (RU)',release:'Release',skip:'Skip to content',
    osHelp:{
      Windows:'Windows 10 and 11, x64. Portable runs without installation.',
      macOS:'For M-series chips, choose Apple Silicon. These builds are not signed with an Apple Developer certificate.',
      Linux:'AppImage is portable. Choose deb for Ubuntu and Debian, rpm for Fedora, or pacman for Arch.'
    },
    disclaimer:'Free and open source under MIT. The default proxy only covers apps that use it. TUN coverage depends on routing rules. Some screens remain in Russian.',
  }
} satisfies Record<Lang,object>;
