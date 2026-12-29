# VPN Builder

**Создай собственный VPN за 4 простых шага с бесплатным приложением с открытым исходным кодом.** Без программирования, аренды VPS и платной подписки на коммерческий VPN. Следуй инструкции на Windows, macOS или Linux, затем подключи совместимый клиент на телефоне по QR-коду.

**Перед настройкой:** нужны собственные аккаунты Cloudflare и Gcore.
[Скачать релиз 1.4.7](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.7) · [Официальный сайт](https://nikitea.github.io/vpn-builder/) · [Проверить SHA-256](https://nikitea.github.io/vpn-builder/verify/) · [English](README.en.md)

VPN Builder (MIT) использует sing-box. Мастер помогает настроить собственные Cloudflare Pages (BPB) и Gcore CDN. По умолчанию системный прокси охватывает приложения, которые его используют. Дополнительный режим TUN требует прав и зависит от маршрутов, исключений и поддержки ОС. Приложение не предоставляет готовый VPN-сервис или бесплатный безлимитный трафик.

---

## Что нового в 1.4.7

- **Главная** показывает выбранный профиль, длительность сеанса, активный узел, задержку и скорость. Ссылки, QR-коды и Telegram-прокси переехали в «Устройства».
- **Восстановление связи** повторяет проверку после потери сети. В автоматическом режиме при включённом переключении доступный резервный узел подхватывает новые соединения. Тест с загрузкой и отправкой по 1 МБ запускается вручную в «Подробнее». Его сбой не отключает VPN.
- **Гостевой доступ** даёт отдельную ссылку и QR-код на 10 минут, час, сутки, 7 или 30 дней. Срок проверяется на сервере. Отдельный ключ можно отозвать досрочно.
- **Перевыпуск ссылки** меняет личный и общий адреса подписки профиля, а также адрес панели BPB. Уже импортированные ключи VPN сохраняют доступ. Если перевыпустить только личную ссылку, общую потребуется опубликовать заново.

В личном профиле откройте **Устройства → Гостевой доступ**. Для ранее созданного профиля нажмите «Обновить Worker в Cloudflare», если приложение предложит это сделать. Задайте имя и срок, затем передайте только гостевую ссылку. Отсчёт идёт с момента создания, даже когда Builder закрыт. Гостевой ключ можно скопировать на несколько устройств, поэтому выдавайте отдельный ключ каждому гостю.

Синхронизация Cloudflare KV может занять минуту или дольше. Открытые соединения проверяют отзыв раз в минуту. Чтение и запись расходуют квоты KV. По желанию можно отмечать примерное время подключения и код узла Cloudflare. Эти данные хранятся до суток. Заранее сообщите об этом гостю. Код узла не определяет местоположение человека.

Подробнее: [примечания к релизу](RELEASE_NOTES.md) и [история изменений](CHANGELOG.md).
---

## Скачать версию 1.4.7

| Платформа | Скачать 1.4.7 |
| --- | --- |
| Windows 10/11 x64 | [Установщик](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-Setup-1.4.7.exe) · [Portable](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-Portable-1.4.7.exe) · [ZIP](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN.Builder-1.4.7-win.zip) |
| macOS | [Apple Silicon](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-arm64.dmg) · [Intel](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-x64.dmg) |
| Linux · AppImage | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-x86_64.AppImage) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-arm64.AppImage) |
| Debian / Ubuntu | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-amd64.deb) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-arm64.deb) |
| Fedora / openSUSE | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-x86_64.rpm) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-aarch64.rpm) |
| Arch Linux | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-x64.pacman) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-aarch64.pacman) |
| Linux · tar.gz | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-x64.tar.gz) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/VPN-Builder-1.4.7-arm64.tar.gz) |

macOS-сборки не подписаны. Для запуска следуй политике безопасности macOS. Перед запуском сверь SHA-256 на [странице проверки](https://nikitea.github.io/vpn-builder/verify/) или по [файлу контрольных сумм релиза](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.7/SHA256SUMS.txt). Хеш проверяет целостность, а сам по себе не подтверждает личность издателя.

**Windows x64 через Scoop:** [манифест проекта](bucket/vpn-builder.json) фиксирует версию и SHA-256 Portable EXE; это не официальный Extras bucket.

```powershell
scoop install https://raw.githubusercontent.com/NikiTea/vpn-builder/main/bucket/vpn-builder.json
```

---

## Как это работает (4 шага)

1. **Авторизация в Cloudflare** — войди через Cloudflare OAuth или собственный API-токен.
2. **Публикация BPB** — мастер создаёт необходимые ключи, KV и Pages-проект.
3. **Настройка Gcore CDN** — вручную по инструкции или через API. Сохраняй учётные данные в тайне.
4. **Запуск и подключение телефона** — включи прокси или опциональный TUN на ПК. Открой «Устройства» и импортируй приватную подписку по QR-коду в совместимом клиенте, например Happ или Hiddify.

В разделе «Профили» можно создавать отдельные профили с изолированной авторизацией. «Общий VPN» (с v1.4.0) объединяет готовые профили в один активный локальный пул. При переключении одиночного профиля удалённые проекты не удаляются. Есть выбор языка RU/EN, но отдельные экраны настройки остаются на русском. Подробные инструкции: [настройка](https://nikitea.github.io/vpn-builder/#setup), [профили](https://nikitea.github.io/vpn-builder/profiles/).

Локальный SOCKS5 для совместимых приложений (например Telegram) можно настроить отдельно; он не превращает телефон или локальную сеть в автоматически защищённый системный туннель.

[Отзыв о первом запуске](https://github.com/NikiTea/vpn-builder/discussions/1) (публичный). Не публикуй свои QR-коды, URL подписки, токены или ключи.

---

## Безопасность и приватность

- Локальное состояние шифруется средствами Electron safeStorage, если доступно подходящее хранилище ОС. На системах без подходящего keyring возможна запись без шифрования; приложение предупреждает об этом.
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
