# VPN Builder

Десктопное приложение для **Windows 11** и **macOS** (Apple Silicon & Intel), которое за 4 шага помогает развернуть **собственный бесплатный личный VPN** на базе **Cloudflare Pages (BPB Worker Panel v5.1.1)** + **Gcore Free CDN** (обход 16 КБ-ограничения Cloudflare без аренды VPS и без привязки банковской карты).

## Возможности

- **4 простых шага без лишних доменов и NS:**
  1. **Cloudflare OAuth** — вход в собственный аккаунт Cloudflare через официальный Wrangler OAuth (с автообновлением токена).
  2. **Автодеплой BPB (1 кнопка)** — автоматическое создание KV-хранилища, проекта Cloudflare Pages (`*.pages.dev`), генерация уникальных ключей (`UUID`, `Trojan`, `securePath`) и загрузка воркера.
  3. **Gcore Free CDN** — пошаговая инструкция со скриншотами (создание ресурса с Origin = `*.pages.dev`, `HTTPS`, `WebSockets`, `Host header` и отключение антибота `WAAP`).
  4. **Готовая подписка и запуск** — ссылка подписки + QR-код для **Happ / Hiddify / v2rayN / v2rayNG**, проверка задержки Gcore IP напрямую и кнопка быстрого запуска личного VPN прямо из приложения.
- **Изолированный браузер для регистрации:** все сайты открываются в отдельном чистом профиле Chrome / Edge / Brave (`--lang=en-US`), не затрагивая основной браузер.
- **Временный прокси регистрации (опционально):** при сборке владелец может вшить свой ключ через `.env` / GitHub Secrets — он работает **только внутри изолированного окна мастера** на время регистрации (никогда не ставится системным прокси ОС, автоматически выключается через 30 минут, при завершении мастера или при закрытии приложения).

## Скачать готовую сборку

Перейдите в раздел **[Releases](../../releases)**:

- **Windows 10/11 (x64):**
  - `VPN-Builder-Setup-1.0.0.exe` — классический установщик
  - `VPN-Builder-Portable-1.0.0.exe` — портативная версия (без установки)
- **macOS (Apple Silicon / Intel):**
  - `VPN-Builder-1.0.0-arm64.dmg` — для чипов M1/M2/M3/M4
  - `VPN-Builder-1.0.0-x64.dmg` — для Intel Mac

> **Примечание для macOS:** сборка не подписана платным сертификатом Apple Developer. Если при первом запуске macOS напишет, что приложение повреждено или от неизвестного разработчика, перетащите `VPN Builder.app` в `/Applications` и выполните в Терминале:
> ```bash
> xattr -cr "/Applications/VPN Builder.app"
> ```

## Клиенты для подключения после настройки

После завершения мастера вы получите ссылку вида `https://<ваш-домен>.gcorecdn.com/<securePath>/gcore` и QR-код:
- **Android / iOS:** Happ, Hiddify, v2rayNG
- **Windows / macOS:** Happ, Hiddify, v2rayN (рекомендуется для повседневной работы в TUN-режиме)

## Локальная сборка из исходников

Требования: **Node.js 20+** (рекомендуется Node 22).

```bash
npm install
npm run typecheck
npm run build
```

Сборка установщиков:
```bash
# Windows (.exe Setup + Portable)
npm run dist:win

# macOS (.dmg arm64 + x64)
npm run dist:mac
```

Скрипт `npm run prepare-assets` автоматически скачивает актуальный бинарник `sing-box` и бандл `BPB-Worker-Panel v5.1.1`.

### Как вшить временный прокси регистрации для друзей (опционально)

Репозиторий **не содержит** никаких личных ключей, доменов или токенов. Чтобы собрать версию с временным прокси для регистрации Gcore:

1. **Локально:** скопируйте `.env.example` в `.env` (файл в `.gitignore`) и заполните:
   ```env
   BOOTSTRAP_SERVER=<gcore-ipv4>
   BOOTSTRAP_PORT=443
   BOOTSTRAP_UUID=<your-vless-uuid>
   BOOTSTRAP_SNI=<your-resource>.gcorecdn.com
   BOOTSTRAP_HOST=<your-resource>.gcorecdn.com
   BOOTSTRAP_PATH=/vl/gcore
   ```
2. **В GitHub Actions (для автосборки Windows + macOS релизов):** добавьте те же переменные в **Settings → Secrets and variables → Actions → Repository secrets** и запушьте тег `v1.0.0` (или запустите workflow вручную через **Run workflow**).

Без этих переменных приложение собирается в обычном режиме прямого подключения (пользователь использует собственный VPN для регистрации в Gcore).

## Безопасность

- В Git никогда не попадают `.env`, `src/main/bootstrap.generated.ts`, бинарники `sing-box`, `raw-worker.js` и пользовательские конфиги.
- Все ключи пользователя (`UUID`, `Trojan`, `securePath`, OAuth-сессия Cloudflare) генерируются локально на его компьютере и хранятся только в системной папке данных приложения (`%APPDATA%\vpn-builder-app` / `~/Library/Application Support/vpn-builder-app`).
