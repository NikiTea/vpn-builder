import type {Lang} from './product';

export const content = {
  ru:{
    title:'VPN Builder — скачать для Windows, macOS и Linux',
    description:'Разверните BPB Worker Panel на Cloudflare Pages, настройте Gcore CDN и получите QR-код для телефона. В версии 1.2.2 есть диагностика подключения.',
    hero: ['Свой прокси','на Cloudflare'],
    pitch:'Настройте BPB на Cloudflare Pages и Gcore CDN без аренды VPS. На экране «Мой VPN» проверьте подключение и отсканируйте QR-код телефоном.',
    download:'Скачать VPN Builder', preview:'Посмотреть интерфейс', steps:'Как настроить', faq:'Частые вопросы', close:'Закрыть',
    dashboard:'Мой VPN с тестовыми данными. Подписка доступна, отвечает один узел из двух, через локальный прокси получен ответ.',
    tour:'Настройка за четыре шага', view:'Открыть снимок экрана', sample:'Интерфейс 1.2.2 с тестовыми данными', next:'Следующий шаг',back:'Предыдущий шаг',
    setup:[
      ['Войдите в Cloudflare','Нажмите «Подключить Cloudflare» и проверьте, какому аккаунту вы даёте доступ в браузере.'],
      ['Установите BPB','Мастер создаст проект Pages и хранилище KV в вашем аккаунте, затем развернёт BPB Worker Panel.'],
      ['Подключите Gcore','Настройте CDN по инструкции в приложении или через API Gcore. Проверьте адрес источника перед сохранением.'],
      ['Проверьте подключение','На экране «Мой VPN» запустите прокси и нажмите «Проверить подключение». Для телефона отсканируйте свой QR-код в совместимом клиенте.']
    ],
    answers:[
      ['Что понадобится для запуска?','Компьютер, аккаунты Cloudflare и Gcore, а также доступ к их панелям. Приложение распространяется бесплатно по лицензии MIT. До создания ресурсов проверьте тарифы, лимиты и правила обоих провайдеров.'],
      ['Что проверяет «Мой VPN» в версии 1.2.2?','Приложение проверяет подписку и узлы Gcore напрямую. Когда локальный прокси включён, отдельно отправляет запрос через него. Если доступна только часть узлов, откройте «Настройки и IP» и посмотрите результат для каждого адреса. Данные и QR-код на снимке демонстрационные.'],
      ['Весь трафик устройства пойдёт через прокси?','Нет. Встроенный клиент меняет настройки системного HTTP/SOCKS-прокси. Приложения, игнорирующие эти настройки, DNS и UDP могут обращаться к сети напрямую. Полноценного режима TUN и блокировки трафика при обрыве связи в нём нет.'],
      ['Есть ли приложение для телефона?','Мастер работает на компьютере. На телефоне импортируйте подписку в совместимый клиент. В QR-коде есть секретная ссылка. Не публикуйте её и не прикладывайте к отчётам об ошибках.'],
      ['Как переключаться между аккаунтами?','В разделе «Мои VPN» выберите «+ Создать ещё VPN». Для каждого профиля сохраняются отдельные настройки и данные входа. Одновременно активен один профиль. При смене профиля локальный прокси останавливается, а проекты на сервере сохраняются.'],
      ['Как проверить загруженный файл?','В окне скачивания откройте «Проверить скачанный файл» и выберите пакет. Браузер сверит SHA-256 с данными релиза на устройстве. Для ручной сверки раскройте SHA-256 под нужной сборкой. В PowerShell используйте Get-FileHash, в macOS — shasum -a 256, в Linux — sha256sum. Совпадение хеша не заменяет цифровую подпись.'],
    ],
    choose:'Выберите сборку', system:'Операционная система', format:'Формат пакета', get:'Скачать',checksum:'Скопировать SHA-256',copied:'Скопировано',copyError:'Выделите значение и скопируйте вручную.',all:'Все версии на GitHub', source:'Исходный код', safety:'Безопасность', manual:'Настроить вручную', release:'Обновление',skip:'К содержимому',
    osHelp:{
      Windows:'Для Windows 10 и 11, x64. Portable запускается без установки.',
      macOS:'Для чипов M выбирайте Apple Silicon. Сборки не подписаны сертификатом Apple Developer.',
      Linux:'AppImage — переносимый формат. Для Ubuntu и Debian выберите deb, для Fedora — rpm, для Arch — pacman.'
    },
    disclaimer:'Интерфейс на русском. Встроенный клиент работает как системный прокси. Для настройки нужны аккаунты Cloudflare и Gcore.',
  },
  en:{
    title:'VPN Builder — download for Windows, macOS and Linux',
    description:'Deploy BPB Worker Panel on Cloudflare Pages, set up Gcore CDN and import a subscription on your phone. Version 1.2.2 adds connection diagnostics.',
    hero:['Your proxy','on Cloudflare'],
    pitch:'Set up BPB on Cloudflare Pages with Gcore CDN. Check your connection and scan a QR code from the new My VPN screen. No VPS required.',
    download:'Download VPN Builder',preview:'Preview app',steps:'Setup guide',faq:'FAQ',close:'Close',
    dashboard:'My VPN with sample data. The subscription, one of two nodes and the local proxy respond.',
    tour:'Set up in four steps',view:'View screenshot',sample:'Version 1.2.2 with sample data',next:'Next step',back:'Previous step',
    setup:[
      ['Sign in to Cloudflare','Select “Подключить Cloudflare” and check which account is active before authorizing access in your browser.'],
      ['Deploy BPB','The wizard creates a Pages project and a KV namespace in your account, then deploys BPB Worker Panel.'],
      ['Connect Gcore','Configure the CDN with the in-app guide or the Gcore API. Check the origin address before saving.'],
      ['Check your connection','Under “Мой VPN” (My VPN), start the proxy and select “Проверить подключение”. Scan your own QR code in a compatible phone app.']
    ],
    answers:[
      ['What do I need to get started?','A desktop computer, Cloudflare and Gcore accounts, and access to their dashboards. The app is free under the MIT license. Check both providers’ plans, usage limits and terms before creating resources. The app interface is in Russian.'],
      ['Does this cover all device traffic?','No. The built-in client changes your system HTTP/SOCKS proxy settings. DNS, UDP and apps that ignore those settings may connect directly. The client does not provide a full-device TUN mode or a firewall kill switch.'],
      ['What does My VPN check in 1.2.2?','The app checks the subscription and Gcore nodes directly. If the local proxy is running, it also sends a request through it. For individual node results, open “Настройки и IP” (Settings and IPs). The screenshot uses sample data and a demo QR code.'],
      ['Can I use a phone?','Run the wizard on a computer. On your phone, import the subscription into a compatible client. The QR code contains a secret link. Keep it private and out of bug reports.'],
      ['How do I switch accounts?','Open “Мои VPN” and choose “+ Создать ещё VPN”. Profiles keep their own settings and login data. Only one can run at a time. Switching stops the local proxy and keeps your remote deployments.'],
      ['How do I verify a download?','Open “Verify a downloaded file” in the download window and select your package. The browser checks SHA-256 on your device. For a manual comparison, expand SHA-256 under the build and use Get-FileHash in PowerShell, shasum -a 256 on macOS, or sha256sum on Linux. A match does not replace a digital signature.'],
    ],
    choose:'Choose a build',system:'Operating system',format:'Package format',get:'Download',checksum:'Copy SHA-256',copied:'Copied',copyError:'Select the value and copy it manually.',all:'All releases on GitHub',source:'Source code',safety:'Security',manual:'Manual setup (RU)',release:'Release',skip:'Skip to content',
    osHelp:{
      Windows:'Windows 10 and 11, x64. Portable runs without installation.',
      macOS:'For M-series chips, choose Apple Silicon. These builds are not signed with an Apple Developer certificate.',
      Linux:'AppImage is portable. Choose deb for Ubuntu and Debian, rpm for Fedora, or pacman for Arch.'
    },
    disclaimer:'The app interface is in Russian. The built-in client is a system proxy. Cloudflare and Gcore accounts are required.',
  }
} satisfies Record<Lang,object>;
