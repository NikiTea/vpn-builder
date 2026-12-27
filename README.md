# VPN Builder

**Личный VPN за 4 клика — без аренды серверов, консоли и платных подписок.**

Десктопное приложение с открытым исходным кодом (MIT) для Windows, macOS и Linux на базе ядра **sing-box**. Автоматически разворачивает связку **Cloudflare Pages (BPB) + Gcore CDN** в ваших бесплатных аккаунтах, работает как полноценный системный VPN (TUN) на ПК и генерирует QR-код с автообновляемой подпиской для смартфонов.

[Скачать релиз 1.4.3](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.3) · [Проверить SHA-256](https://nikitea.github.io/vpn-builder/verify/) · [English](README.en.md)

---

## Чем VPN Builder лучше обычных клиентов

* **Подбор узла под конкретную задачу.** Приложение тестирует узлы не просто по пингу, а по реальной доступности выбранного сервиса (**YouTube**, **Discord**, **OpenAI / Anthropic**). При деградации канала трафик мгновенно уходит на резервный узел через Clash API без разрыва соединения.
* **Рентген всей цепочки соединения.** Встроенная 5-шаговая диагностика проверяет путь от начала до конца (`DNS → TLS Gcore → Подписка BPB → WebSocket 101 → Туннель`) и сразу подсказывает, какую настройку поправить, если CDN режет трафик.
* **Автообновляемая подписка в облаке.** Общий пул ваших узлов сохраняется в Cloudflare KV (`/combined`) с предварительной проверкой ключей. Смартфон сам подтягивает свежие IP каждые 12 часов по одной ссылке.
* **Живой монитор соединений и правила сайтов.** Видно, какое приложение и на какой узел отправляет запросы прямо сейчас, любое соединение можно закрыть в один клик, а для любого домена или программы — заранее проверить сработавшее правило маршрутизации.
* **Локальный SOCKS5 для Telegram.** Встроенный прокси раздаётся в домашнюю Wi-Fi сеть, чтобы подключить телефон без установки дополнительных клиентов.

---

## Скачать версию 1.4.3

* **Windows (10 / 11 x64):** [Установщик (.exe)](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-Setup-1.4.3.exe) · [Portable](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-Portable-1.4.3.exe) · Установка через Scoop: `scoop install https://raw.githubusercontent.com/NikiTea/vpn-builder/main/bucket/vpn-builder.json`
* **macOS:** [Apple Silicon (.dmg)](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-arm64.dmg) · [Intel (.dmg)](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x64.dmg) *(при первом запуске разрешите запуск неподписанного приложения в «Настройки → Конфиденциальность и безопасность»)*
* **Linux (x64 / ARM64):** [AppImage](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x86_64.AppImage) · [.deb (Ubuntu/Debian)](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-amd64.deb) · [.rpm (Fedora/openSUSE)](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x86_64.rpm) · [.pacman (Arch)](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x64.pacman) · [.tar.gz](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x64.tar.gz)

> **Проверка целостности:** сверьте контрольную сумму скачанного файла на [странице проверки SHA-256](https://nikitea.github.io/vpn-builder/verify/).

---

## Как это работает (4 шага)

1. **Авторизация в Cloudflare** — безопасный вход через официальный OAuth.
2. **Автодеплой воркера** — приложение само создаёт KV-хранилище, генерирует уникальные ключи (UUID, Trojan, `securePath`) и разворачивает панель на `*.pages.dev`.
3. **Подключение Gcore Free CDN** — пошаговый мастер помогает привязать бесплатный CDN-домен для защиты от блокировок по IP.
4. **Запуск и перенос на телефон** — включайте VPN на ПК (в режиме системного прокси или полного **TUN + Kill Switch**) и сканируйте QR-код в **Happ**, **Hiddify**, **v2rayNG** или **Nekoray**.

---

## Безопасность и приватность

* **Нулевая телеметрия:** все ключи и токены генерируются на вашем устройстве и шифруются средствами ОС (`Electron safeStorage`).
* **Без следов на диске:** конфигурация передаётся в `sing-box` через стандартный поток `stdin`.
* **Портативные бэкапы:** поддерживается экспорт и восстановление зашифрованных резервных копий профиля (`.vpnbak`).
* **Обход DPI и утечек:** встроенный DoH DNS, строгий TLS 1.3, выбор uTLS-отпечатка, TLS Fragment, блокировка рекламы и проверка утечек (Leak Test).

---

## Сборка из исходников

Требуется **Node.js 24 LTS**. Подробная документация по архитектуре и тестированию находится в [docs/connection-architecture.md](docs/connection-architecture.md) и [TESTING.md](TESTING.md).

```bash
npm ci
node scripts/gen-bootstrap.mjs
npm run prepare-assets
npm run typecheck && npm test
npm run dist:win # или dist:mac / dist:linux
```

---

## Важное примечание

Приложение распространяется по лицензии **MIT**. Для работы требуются собственные аккаунты Cloudflare и Gcore; перед развёртыванием убедитесь, что ваш сценарий соответствует их условиям использования (включая п. 2.2.1(j) правил Cloudflare) и бесплатным квотам.

Полная история изменений доступна в [CHANGELOG.md](CHANGELOG.md) и [RELEASE_NOTES.md](RELEASE_NOTES.md).
