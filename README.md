# VPN Builder

**Создай собственный VPN за 4 простых шага с бесплатным приложением с открытым исходным кодом.** Без программирования, аренды VPS и платной подписки на коммерческий VPN. Следуй инструкции на Windows, macOS или Linux, затем подключи совместимый клиент на телефоне по QR-коду.

**Перед настройкой:** нужны собственные аккаунты Cloudflare и Gcore. [Cloudflare Self-Serve Agreement, п. 2.2.1(j)](https://www.cloudflare.com/terms/) запрещает предоставление VPN и аналогичных прокси-сервисов без прямо выраженного письменного разрешения. Развёртывай проект только там, где такой сценарий разрешён. Бесплатность использования зависит от тарифов, квот и условий обоих провайдеров; возможны расходы. [Тарифы Gcore](https://gcore.com/pricing/edge-network).

[Скачать релиз 1.4.3](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.3) · [Официальный сайт](https://nikitea.github.io/vpn-builder/) · [Проверить SHA-256](https://nikitea.github.io/vpn-builder/verify/) · [English](README.en.md)

VPN Builder (MIT) использует sing-box. Мастер помогает настроить собственные Cloudflare Pages (BPB) и Gcore CDN. По умолчанию системный прокси охватывает приложения, которые его используют. Дополнительный режим TUN требует прав и зависит от маршрутов, исключений и поддержки ОС. Приложение не предоставляет готовый VPN-сервис или бесплатный безлимитный трафик.

---

## Что нового в 1.4.3

- **Подбор узла для YouTube, Discord и AI.** Проверь доступность выбранного сервиса на узлах текущего пула и выбери самый быстрый из успешно проверенных. AI-тест проверяет сетевой доступ к API OpenAI и Anthropic, а не работу их приложений или доступность аккаунта. Результат действует в момент проверки.
- **Поэтапная диагностика.** Отображаются DNS, TLS-сертификат Gcore, подписка BPB, WebSocket и запрос через туннель. Для каждого этапа есть результат и подсказка; одна ошибка TLS не доказывает вмешательство DPI.
- **Обновляемые подписки.** Состав общей подписки проверяется перед публикацией в Cloudflare KV. Интервал обновления для совместимых клиентов — 12 часов. Ссылка не зависит от включённого ПК, пока действуют ресурсы провайдеров. После изменения пула опубликуй его повторно; старым профилям требуется публикация из обновлённого Builder.
- **Быстрый резерв.** Защищённый локальный Clash API переключает узел для новых соединений без перезапуска sing-box. Существующее соединение может оборваться или потребовать переподключения; ручной выбор имеет приоритет.
- **Правила и соединения.** Статус правил для отдельных сайтов и экран активных соединений помогают посмотреть, куда направляется трафик. Отдельное соединение можно закрыть.

Подробнее: [примечания к релизу](RELEASE_NOTES.md) и [история изменений](CHANGELOG.md).
---

## Скачать версию 1.4.3

| Платформа | Скачать 1.4.3 |
| --- | --- |
| Windows 10/11 x64 | [Установщик](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-Setup-1.4.3.exe) · [Portable](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-Portable-1.4.3.exe) · [ZIP](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN.Builder-1.4.3-win.zip) |
| macOS | [Apple Silicon](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-arm64.dmg) · [Intel](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x64.dmg) |
| Linux · AppImage | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x86_64.AppImage) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-arm64.AppImage) |
| Debian / Ubuntu | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-amd64.deb) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-arm64.deb) |
| Fedora / openSUSE | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x86_64.rpm) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-aarch64.rpm) |
| Arch Linux | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x64.pacman) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-aarch64.pacman) |
| Linux · tar.gz | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x64.tar.gz) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-arm64.tar.gz) |

macOS-сборки не подписаны. Для запуска следуй политике безопасности macOS. Перед запуском сверь SHA-256 на [странице проверки](https://nikitea.github.io/vpn-builder/verify/) или по [файлу контрольных сумм релиза](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/SHA256SUMS.txt). Хеш проверяет целостность, а сам по себе не подтверждает личность издателя.

**Windows x64 через Scoop:** [манифест проекта](bucket/vpn-builder.json) фиксирует версию и SHA-256 Portable EXE; это не официальный Extras bucket.

```powershell
scoop install https://raw.githubusercontent.com/NikiTea/vpn-builder/main/bucket/vpn-builder.json
```

---

## Как это работает (4 шага)

1. **Авторизация в Cloudflare** — войди через Wrangler OAuth или собственный API-токен.
2. **Публикация BPB** — мастер создаёт необходимые ключи, KV и Pages-проект.
3. **Настройка Gcore CDN** — вручную по инструкции или через API. Сохраняй учётные данные в тайне.
4. **Запуск и подключение телефона** — включи прокси или опциональный TUN на ПК и импортируй приватную подписку по QR-коду в совместимом клиенте, например Happ или Hiddify.

В разделе «Мои VPN» можно создавать отдельные профили с изолированной авторизацией. «Общий VPN» (с v1.4.0) объединяет готовые профили в один активный локальный пул. При переключении одиночного профиля удалённые проекты не удаляются. Есть выбор языка RU/EN, но отдельные экраны настройки остаются на русском. Подробные инструкции: [настройка](https://nikitea.github.io/vpn-builder/#setup), [профили](https://nikitea.github.io/vpn-builder/profiles/).

Локальный SOCKS5 для совместимых приложений (например Telegram) можно настроить отдельно; он не превращает телефон или локальную сеть в автоматически защищённый системный туннель.

[Отзыв о первом запуске](https://github.com/NikiTea/vpn-builder/discussions/1) (публичный). Не публикуй свои QR-коды, URL подписки, токены или ключи.

---

## Безопасность и приватность

- Локальное состояние шифруется средствами Electron safeStorage, если доступно подходящее хранилище ОС. Wrangler OAuth хранится отдельно в каталоге конфигурации Wrangler. На системах без подходящего keyring возможна запись без шифрования; приложение предупреждает об этом.
- Конфигурация sing-box передаётся через stdin; локальные файлы состояния, резервных копий и кэша всё равно существуют. Экспорт переносимой резервной копии (.vpnbak) использует отдельный пароль; не делись им.
- Доступны DoH, TLS 1.3, uTLS, режимы TLS Fragment, фильтрация рекламы, исключения и проверки утечек. Они не гарантируют доступность сервисов или отсутствие всех утечек. Kill Switch — отдельная опциональная защита ОС; удержание системного прокси не заменяет её.
- В публичных сборках по умолчанию нет общих регистрационных ключей. [Политика безопасности](SECURITY.md) и [проверки](TESTING.md).

---

## Сборка из исходников

Требуется **Node.js 24 LTS**. Подробная документация по архитектуре и тестированию находится в [docs/connection-architecture.md](docs/connection-architecture.md) и [TESTING.md](TESTING.md).

```bash
npm ci
node scripts/gen-bootstrap.mjs
npm run prepare-assets
npm run typecheck && npm test
npm run build
npm run dist:win # или dist:mac / dist:linux
```

---

Если метаданные контрольных сумм BPB отсутствуют, используй переменные BPB_WORKER_SHA256 или BPB_ZIP_SHA256 только с независимо проверенной SHA-256 официального файла. Не отключай проверку.

## Важное примечание

Приложение бесплатно для загрузки и распространяется по лицензии **MIT**; оно не является поставщиком VPN. Использование инфраструктуры Cloudflare и Gcore регулируется отдельно. Прежде чем развёртывать проект, проверь условия, разрешения, тарификацию и квоты. При нарушении условий или исчерпании лимитов работа может быть ограничена.

Полная история изменений доступна в [CHANGELOG.md](CHANGELOG.md) и [RELEASE_NOTES.md](RELEASE_NOTES.md).
