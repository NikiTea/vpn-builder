# VPN Builder

**[Выбрать сборку и проверить SHA-256](https://nikitea.github.io/vpn-builder/)** · [Последний релиз](https://github.com/NikiTea/vpn-builder/releases/latest) · [Настройка вручную](https://github.com/NikiTea/cloudflare-vpn) · [English](README.en.md)

**Свой VPN за 4 простых шага.** Без кода, аренды сервера и платной подписки на VPN. Скачайте бесплатное приложение с открытым кодом (MIT) для Windows, macOS или Linux. Чтобы подключить телефон, отсканируйте личный QR-код в совместимом клиенте.

**До настройки** проверьте, разрешён ли ваш сценарий. Нужны аккаунты Cloudflare и Gcore. [Пункт 2.2.1(j) условий Cloudflare](https://www.cloudflare.com/terms/) запрещает предоставлять VPN и аналогичные прокси-сервисы без прямого письменного разрешения. Развёртывайте сервис только при наличии права на это. Бесплатное использование зависит от условий, тарифов и квот обоих провайдеров. [Тарифы Gcore](https://gcore.com/pricing/edge-network).

**Новое в [1.4.2](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.2)** — исправления маршрутизации через прокси (Cloudflare/Gcore/диагностика), автоперехода на резервный профиль и сохранения режима **«Общий VPN»** при сбоях, строгий отказ и откат при ошибке **Kill Switch** (`netsh`/elevated TUN), автоочистка origin-групп Gcore, fallback `gcore:autoSetup` на личный VPN, честный **Leak Test** для DNS и замена `Get-FileHash` на `.NET SHA256`. Подробнее — в [RELEASE_NOTES.md](RELEASE_NOTES.md).

По умолчанию работает системный HTTP/SOCKS-прокси. Программы, которые игнорируют настройки прокси, могут подключаться напрямую. В режиме **TUN** охват зависит от правил маршрутизации и исключений. В Windows фоновый компонент TUN запрашивает права администратора.

| Система | Скачать 1.4.2 |
| --- | --- |
| Windows 10/11 x64 | [Установщик](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-Setup-1.4.2.exe) · [Portable](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-Portable-1.4.2.exe) |
| macOS | [Apple Silicon](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-arm64.dmg) · [Intel](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-x64.dmg) |
| Linux · AppImage | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-x86_64.AppImage) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-arm64.AppImage) |
| Debian / Ubuntu | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-amd64.deb) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-arm64.deb) |
| Fedora / openSUSE | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-x86_64.rpm) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-aarch64.rpm) |
| Arch Linux | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-x64.pacman) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-aarch64.pacman) |
| Linux · tar.gz | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-x64.tar.gz) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.2/VPN-Builder-1.4.2-arm64.tar.gz) |

[**Проверить скачанный файл**](https://nikitea.github.io/vpn-builder/verify/) · [Как прошёл первый запуск?](https://github.com/NikiTea/vpn-builder/discussions/1)

Браузер сверяет SHA-256 с данными релиза на устройстве. На странице проверки есть пример на двух файлах одинакового размера и команды для терминала. Сборка для macOS не подписана сертификатом Apple Developer. Перед запуском ознакомьтесь с [ограничениями и рекомендациями по безопасности](SECURITY.md).

[![Мой VPN в версии 1.3.3 с демонстрационными данными](https://nikitea.github.io/vpn-builder/step-4.png)](https://nikitea.github.io/vpn-builder/step-4.png)

*Демонстрационный профиль. Собственную ссылку подписки и QR-код держите в секрете.*

[Все четыре шага настройки](https://nikitea.github.io/vpn-builder/#setup) · [Как переключать профили](https://nikitea.github.io/vpn-builder/profiles/) · [Ответы на вопросы](https://nikitea.github.io/vpn-builder/#faq)

## Установка через Scoop для Windows x64

Если у вас уже есть [Scoop](https://scoop.sh/), можно установить Portable 1.2.2 из [манифеста проекта](bucket/vpn-builder.json). В нём указаны адрес файла на GitHub Releases и контрольная сумма SHA-256. Манифест не входит в официальный каталог Extras.

```powershell
scoop install https://raw.githubusercontent.com/NikiTea/vpn-builder/main/bucket/vpn-builder.json
```

Для обычной установки без Scoop выберите **Установщик** в таблице выше.

## Возможности

- **4 простых шага для настройки:**
  1. **Cloudflare OAuth** — вход в собственный аккаунт Cloudflare через официальный Wrangler OAuth (с автообновлением токена).
  2. **Автодеплой BPB (1 кнопка)** — автоматическое создание KV-хранилища, проекта Cloudflare Pages (`*.pages.dev`), генерация уникальных ключей (`UUID`, `Trojan`, `securePath`) и загрузка воркера.
  3. **Gcore Free CDN** — пошаговая инструкция со скриншотами (создание ресурса с Origin = `*.pages.dev`, `HTTPS`, `WebSockets`, `Host header` и отключение антибота `WAAP`).
  4. **Мой VPN** — ссылка подписки + QR-код для **Happ / Hiddify / v2rayN / v2rayNG / Nekoray**, проверка задержки Gcore IP напрямую, кнопка быстрого запуска личного VPN и встроенный **SOCKS5-прокси для Telegram** (в том числе по домашней Wi-Fi сети для телефона).
- **Несколько профилей.** Для первого входа используется основной браузер. При добавлении нового профиля мастер по возможности открывает отдельный браузерный профиль. Перед авторизацией проверьте выбранный аккаунт.

## Установка в Linux


Доступны сборки для архитектуры **x64** (обычные ПК/ноутбуки) и **arm64** (ARM-ноутбуки, Raspberry Pi, серверы):

- **Универсальный формат для любого дистрибутива (AppImage):**
  - `VPN-Builder-1.4.2-x86_64.AppImage` / `VPN-Builder-1.4.2-arm64.AppImage`
  ```bash
  chmod +x VPN-Builder-1.4.2-x86_64.AppImage
  ./VPN-Builder-1.4.2-x86_64.AppImage
  ```
  > Если AppImage не запускается в вашей системе, выберите пакет для своего дистрибутива из таблицы выше.

- **Debian / Ubuntu / Linux Mint / Pop!_OS / Kali (`.deb`):**
  - `VPN-Builder-1.4.2-amd64.deb` / `VPN-Builder-1.4.2-arm64.deb`
  ```bash
  sudo apt install ./VPN-Builder-1.4.2-amd64.deb
  ```

- **Fedora / RHEL / CentOS / Rocky / AlmaLinux / openSUSE (`.rpm`):**
  - `VPN-Builder-1.4.2-x86_64.rpm` / `VPN-Builder-1.4.2-aarch64.rpm`
  ```bash
  # Fedora / RHEL / Rocky
  sudo dnf install ./VPN-Builder-1.4.2-x86_64.rpm

  # openSUSE
  sudo zypper install ./VPN-Builder-1.4.2-x86_64.rpm
  ```

- **Arch Linux / Manjaro / EndeavourOS / CachyOS (`.pacman`):**
  - `VPN-Builder-1.4.2-x64.pacman` / `VPN-Builder-1.4.2-aarch64.pacman`
  ```bash
  sudo pacman -U VPN-Builder-1.4.2-x64.pacman
  ```

- **Любой другой дистрибутив (Gentoo, NixOS, Void, Slackware и др. — `.tar.gz`):**
  - `VPN-Builder-1.4.2-x64.tar.gz` / `VPN-Builder-1.4.2-arm64.tar.gz`
  ```bash
  tar -xzf VPN-Builder-1.4.2-x64.tar.gz
  cd VPN-Builder-1.4.2-x64
  ./vpn-builder
  ```

> **Системный прокси на Linux:** автоматическое переключение системного прокси поддерживается в **GNOME / Cinnamon / MATE** (`gsettings`) и **KDE Plasma 5/6** (`kwriteconfig`). В минималистичных оконных менеджерах (i3, Sway, Hyprland и др.) используйте готовую ссылку подписки в Hiddify, Nekoray или v2rayN.

## Клиенты для подключения после настройки

После завершения мастера вы получите ссылку вида `https://<ваш-домен>.gcorecdn.com/<securePath>/gcore` и QR-код:
- **Android / iOS:** Happ, Hiddify, v2rayNG
- **Windows / macOS:** Happ, Hiddify, v2rayN (рекомендуется для повседневной работы в TUN-режиме)
- **Linux:** Hiddify, Nekoray / Nekobox, v2rayN

## Локальная сборка из исходников

Для разработки рекомендуется **Node.js 24**. Перед проверкой типов нужно сгенерировать локальный модуль конфигурации.

```bash
npm ci
node scripts/gen-bootstrap.mjs
npm run typecheck
npm test
npm run build
```

Сборка установщиков:
```bash
# Windows (.exe Setup + Portable)
npm run dist:win

# macOS (.dmg arm64 + x64)
npm run dist:mac

# Linux (AppImage, deb, rpm, pacman, tar.gz — x64 + arm64)
npm run dist:linux
```

Скрипт `npm run prepare-assets` автоматически скачивает фиксированную версию `sing-box v1.14.9` и бандл `BPB-Worker-Panel v5.1.1`.

## Безопасность

- Конфигурация пользователя (`UUID`, `Trojan`, `securePath`) генерируется локально, а OAuth-сессия выдаётся Cloudflare. Локальные данные находятся в системной папке приложения:
  - **Windows:** `%APPDATA%\vpn-builder-app`
  - **macOS:** `~/Library/Application Support/vpn-builder-app`
  - **Linux:** `~/.config/vpn-builder-app`


## Что нового в 1.3.1

- **Безопасность и шифрование:** зашифрованный DoH DNS (`Cloudflare` / `Quad9` / `AdGuard`) через туннель, строгий TLS 1.3, выбор `uTLS`-отпечатка, обход DPI (`TLS Fragment`), запуск `sing-box` через `stdin`, портативные зашифрованные бэкапы `.vpnbak`, ротация ключей профиля, миграция на асинхронный `safeStorage` и расширенное маскирование логов.
- **Маршрутизация и диагностика:** опциональный режим **TUN + Kill Switch** (`strict_route`), раздельное туннелирование (RU-сайты напрямую + свои исключения), блокировка рекламы, **Leak Test**, **тест скорости** и **сканер Clean IP** (до 30 кандидатов с SSRF-защитой).
- **Приложение и трей:** сворачивание в трей с индикатором статуса, автозапуск (`--hidden`) и проверка обновлений на GitHub Releases. Полный список изменений — в [RELEASE_NOTES.md](RELEASE_NOTES.md).

## Что нового в 1.2.2

- Настроенный профиль открывается на экране «Мой VPN». Настройки и результаты для отдельных узлов доступны через **«Настройки и IP»**.
- Диагностика показывает результат для подписки, узлов Gcore и локального прокси раздельно.
- Обновлены обработка сетевых ошибок и восстановление системных настроек прокси. [Изменения](CHANGELOG.md) · [Что проверялось](TESTING.md).

## Что нового в 1.2.1

- В верхней панели появилась кнопка **Мои VPN** → **+ Создать ещё VPN**. Пройдите прежние четыре шага с другим аккаунтом Cloudflare.
- Старый VPN остаётся в исходном каталоге `userData`; новые получают отдельные `state.json`, `cf-auth` и профиль браузера в `userData/profiles/<id>/`. Активный профиль запоминается в `profiles.json`.
- При переключении локальные прокси останавливаются, системный прокси восстанавливается. Удалённых ресурсов это не удаляет. В 1.4.0 на вкладке «Единый VPN» можно объединить несколько профилей в общий пул.
- OAuth нового VPN открывается в отдельном Chrome/Edge (если установлен), с временным прокси при наличии или напрямую. При открытии обычного браузера смените аккаунт вручную. Если OAuth-пользователь состоит в нескольких Cloudflare-аккаунтах, для нового профиля пока выбирается первый доступный аккаунт.
- Оригинальный CSS сохранён; безопасность, диагностика и резервные копии перенесены в сворачиваемые разделы вкладки настроек.
- Перед обновлением сохраните копию каталога данных приложения. Пользуйтесь отдельными профилями для легитимных аккаунтов и соблюдайте ограничения провайдеров.

## Что нового в 1.2.0

- Восстановление шага мастера при запуске, включая сохранение полученного домена Gcore до успешного передеплоя BPB.
- Автоматический перезапуск sing-box после неожиданного выхода (до 5 попыток с увеличивающейся задержкой на сеанс). Проверяется доступность локального порта.
- Настройка «Не отключать системный прокси при сбое» (по умолчанию выключена). **Это не полноценный Kill Switch:** приложения, не использующие системный прокси, могут подключаться напрямую, в том числе DNS и UDP. При штатном выходе или перезапуске приложения исходный системный прокси восстанавливается.
- Проверка HTTP 204 через локальный прокси; TLS-пинг узлов и прямая проверка подписки сохранены. Пинг не является измерением пропускной способности.
- `state.json` автоматически шифруется Electron safeStorage, если системное хранилище доступно. На Linux с backend `basic_text` шифрование не используется и показывается предупреждение. При ошибке расшифровки файл не заменяется.
- Экспорт и восстановление `.vpnbackup` для того же пользователя ОС с доступом к тому же ключу. OAuth-сессия не экспортируется. Для восстановления остановите прокси, закройте операции деплоя и выберите файл в настройках.
- Wrangler по-прежнему хранит OAuth в своём TOML; на Unix ограничены права файла и каталога. Рабочие конфиги sing-box записываются с ограниченными правами и удаляются после остановки, когда это возможно. При аварийном завершении всей программы остаточные файлы могут сохраниться.
- Публичные сборки больше не содержат общего bootstrap-ключа по умолчанию. Для запуска задайте переменные `BOOTSTRAP_*` в окружении процесса. Для частной сборки с прежним поведением требуется явно включить `BOOTSTRAP_ALLOW_EMBEDDED=1` в `.env` или одноимённой Actions variable. Не распространяйте такие сборки публично: ключ извлекаем.
- Версии внешних компонентов фиксированы; SHA-256 скачиваемых файлов сравнивается с digest из метаданных релиза GitHub. Если digest BPB отсутствует, укажите проверенный `BPB_WORKER_SHA256` или `BPB_ZIP_SHA256`. Непроверенные локальные файлы не используются. Кэш контролируется локальным хэшем, это не подпись издателя.

### Сборка и проверки

Рекомендуется Node.js 24 LTS (зависимости требуют более новый Node.js, чем 22.16).

```bash
npm ci
node scripts/gen-bootstrap.mjs
npm run typecheck
npm test
npm run prepare-assets
npm run build
```

Для Windows-установщика: `npm run dist:win`. GitHub Actions выполняет проверки перед упаковкой.

Проверьте правила, лимиты и допустимость использования [Cloudflare](https://www.cloudflare.com/terms/) и [Gcore](https://gcore.com/legal) перед созданием ресурсов. Бесплатный тариф не гарантирует бессрочную доступность. BPB v5.1.1 официально ориентирован на собственный онлайн-мастер; локальная модификация worker в этом проекте требует отдельного тестирования при каждом обновлении.

[English overview](README.en.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [Roadmap](ROADMAP.md)
