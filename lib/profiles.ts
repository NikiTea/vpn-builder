import {repo} from './product';

export const source = repo+'/blob/v1.2.2/';
export const article={
  ru:{
    title:'Как переключать профили Cloudflare в VPN Builder',
    description:'Два аккаунта в одном окне. Где хранятся настройки, что происходит с локальным прокси и почему при переключении профиля обновляется QR-код.',
    caption:'Окно «Мои VPN» в версии 1.2.2. Адреса и проекты в примере вымышлены.',
    intro:'Допустим, один профиль уже настроен, а для второго у вас другой аккаунт Cloudflare. Важно сохранить первый проект, не перепутать данные входа и показать на телефоне QR-код нужного профиля. Ниже — историческое руководство по 1.2.2; снимок, структура и ссылки на код относятся к той версии. В актуальном VPN Builder 1.4.6 также можно объединить профили в общий пул на вкладке «Общий VPN» и опубликовать обновляемую подписку после проверки состава. После изменения пула опубликуйте его повторно. Нужны разрешение провайдеров, их аккаунты и соблюдение тарифов и квот.',
    label:'Руководство',
    headings:['Как добавить второй профиль','Что произойдёт при переключении','Где лежат настройки','Что проверено в версии 1.2.2'],
    steps:[
      'В верхней панели откройте «Мои VPN». Посмотрите на метку «Текущий» и название проекта. Если мастер занят, дождитесь окончания операции.',
      'Выберите «+ Создать ещё VPN». При появлении окна Cloudflare проверьте аккаунт. Если мастер открыл обычный браузер, в нём может быть активен предыдущий вход.',
      'Пройдите шаги установки BPB и настройки Gcore для нового проекта. Для существующего профиля вместо создания нажмите «Открыть».',
      'Вернитесь в «Мои VPN», проверьте имя текущего проекта и только после этого импортируйте подписку. Не отправляйте QR-код в общий чат или в отчёт об ошибке.'
    ],
    notes:[
      'При переключении локальное соединение прервётся. Удалённый проект остаётся в вашем аккаунте. Если вам нужен прокси, запустите его снова для выбранного профиля. В 1.2.2 одновременно активен один профиль; общий пул доступен в более новых версиях.',
      'Встроенный клиент меняет настройки системного прокси. Приложения, игнорирующие их, могут работать напрямую. Профиль в VPN Builder не изолирует программы в операционной системе.',
      'В версии 1.2.2 главный процесс Electron проверяет, свободен ли мастер. Затем отменяет повторное подключение, дожидается локальной очереди, восстанавливает системные настройки прокси и останавливает sing-box. После выбора другого профиля окно загружается заново. Так QR-код и состояние формы входа формируются из выбранных данных.',
      'Индекс хранит список профилей и идентификатор активного. Старый профиль остаётся в корневой папке данных приложения. Для новых создаются отдельные каталоги. Ниже показана часть структуры, без секретов и содержимого файлов.',
      'В каталоге cf-auth хранятся данные авторизации Wrangler. Если вход выполнялся в отдельном браузере, у профиля есть своя папка clean-browser-profile. Не публикуйте эти каталоги и не переносите их в другой аккаунт.',
      'Регрессионные тесты проверяют, что новый профиль получает отдельные ключи и каталог входа, что выбор сохраняется при перезапуске и что мастер отклоняет несовпадение аккаунта. Тесты используют имитацию файловой системы и внешних вызовов. Реальный вход и доступность сети зависят от вашего окружения.'
    ],
    read:'Код и тесты',home:'К скачиванию',files:['Хранение профилей','Порядок переключения','Регрессионные тесты'],
  },
  en:{
    title:'Switching Cloudflare profiles in VPN Builder',
    description:'Use two accounts on the same desktop. See how the app stops a proxy, keeps sign-in data separate and reloads the right subscription QR code.',
    caption:'The My VPNs dialog in version 1.2.2, with example addresses and project names.',
    intro:'You have one deployment and want to add a second Cloudflare account. You want to keep the first project, avoid mixing up logins and scan the right subscription on your phone. The historical guide below documents 1.2.2; its screenshot, state layout and source links refer to that version. Current VPN Builder 1.4.6 can also group profiles in Unified VPN and publish a validated, refreshable subscription. Republish it after pool changes. Provider accounts, permission, plan terms and quotas still apply.',
    label:'Guide',
    headings:['Add a second profile','What happens when you switch','Where the state lives','What the tests cover in 1.2.2'],
    steps:[
      'Open “Мои VPN” (My VPNs) in the top bar. Check the project marked “Текущий” (Current). Wait for any operation in progress to finish.',
      'Select “+ Создать ещё VPN” (Create another VPN). Check the account shown on the Cloudflare authorization page. If the wizard opens your usual browser, your previous login might still be active.',
      'Follow the BPB deployment and Gcore steps for the new project. To switch to a profile you already have, use “Открыть” (Open) instead.',
      'Reopen My VPNs to confirm the active project before importing its subscription. Never share a subscription QR code in a public chat or issue report.'
    ],
    notes:[
      'Switching interrupts the local connection. The remote project stays in your account. If you need the proxy, start it again for the selected profile. In 1.2.2 only one profile runs at a time; newer releases support a shared pool.',
      'The client changes system proxy settings. Apps that ignore them can connect directly. A VPN Builder profile does not isolate other programs on your computer.',
      'In 1.2.2 the Electron main process checks for pending operations. It cancels reconnect attempts, waits for the local queue, restores system proxy settings and stops sing-box. After selecting a different profile it reloads the window. The sign-in form and QR code are then rebuilt from the selected state.',
      'An index holds the list of profiles and the active ID. The original profile stays at the root of the app data directory. Each new profile gets its own directory. This partial layout leaves out file contents and credentials.',
      'Wrangler keeps authorization data under cf-auth. When the separate browser is used, it has a profile-specific clean-browser-profile directory. Keep both directories private and do not copy them between accounts.',
      'The regression tests check that a new profile gets separate keys and a sign-in directory, that the active profile survives a restart and that a deployment with a mismatched account is rejected. They use a mock filesystem and simulated external calls. Your actual login and network behavior will depend on your environment.'
    ],
    read:'Source and tests',home:'Back to downloads',files:['Profile storage','Switch sequence','Regression tests'],
  },
};
export const tree = [
  'userData/',
  '├─ profiles.json',
  '├─ state.json',
  '├─ cf-auth/',
  '└─ profiles/',
  '   └─ <id>/',
  '      ├─ state.json',
  '      └─ cf-auth/'
].join('\n');
export const files = ['src/main/store.ts#L24-L73','src/main/index.ts#L320-L364','tests/regressions.test.cjs#L221-L270'];
