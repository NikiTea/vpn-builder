# VPN Builder

Десктопное приложение для **Windows 10/11**, **macOS** (Apple Silicon & Intel) и **Linux** (все дистрибутивы, x64 & arm64), которое за 4 шага помогает развернуть **собственный бесплатный личный VPN** на базе **Cloudflare Pages (BPB Worker Panel v5.1.1)** + **Gcore Free CDN** (обход 16 КБ-ограничения Cloudflare без аренды VPS и без привязки банковской карты).

## Возможности

- **4 простых шага без лишних доменов и NS:**
  1. **Cloudflare OAuth** — вход в собственный аккаунт Cloudflare через официальный Wrangler OAuth (с автообновлением токена).
  2. **Автодеплой BPB (1 кнопка)** — автоматическое создание KV-хранилища, проекта Cloudflare Pages (`*.pages.dev`), генерация уникальных ключей (`UUID`, `Trojan`, `securePath`) и загрузка воркера.
  3. **Gcore Free CDN** — пошаговая инструкция со скриншотами (создание ресурса с Origin = `*.pages.dev`, `HTTPS`, `WebSockets`, `Host header` и отключение антибота `WAAP`).
  4. **Готовая подписка и запуск** — ссылка подписки + QR-код для **Happ / Hiddify / v2rayN / v2rayNG / Nekoray**, проверка задержки Gcore IP напрямую, кнопка быстрого запуска личного VPN и встроенный **SOCKS5-прокси для Telegram** (в том числе по домашней Wi-Fi сети для телефона).
- **Изолированный браузер для регистрации:** все сайты открываются в отдельном чистом профиле Chrome / Chromium / Edge / Brave / Vivaldi (`--lang=en-US`), не затрагивая основной браузер.

## Скачать готовую сборку

Перейдите в раздел **[Releases](../../releases)**:

### Windows 10/11 (x64)
- `VPN-Builder-Setup-1.1.0.exe` — классический установщик
- `VPN-Builder-Portable-1.1.0.exe` — портативная версия (без установки)

### macOS (Apple Silicon / Intel)
- `VPN-Builder-1.1.0-arm64.dmg` — для чипов M1/M2/M3/M4
- `VPN-Builder-1.1.0-x64.dmg` — для Intel Mac

> **Примечание для macOS:** сборка не подписана платным сертификатом Apple Developer. Если при первом запуске macOS напишет, что приложение повреждено или от неизвестного разработчика, перетащите `VPN Builder.app` в `/Applications` и выполните в Терминале:
> ```bash
> xattr -cr "/Applications/VPN Builder.app"
> ```

### Linux (все дистрибутивы, x64 и arm64)

Доступны сборки для архитектуры **x64** (обычные ПК/ноутбуки) и **arm64** (ARM-ноутбуки, Raspberry Pi, серверы):

- **Универсальный формат для любого дистрибутива (AppImage):**
  - `VPN-Builder-1.1.0-x64.AppImage` / `VPN-Builder-1.1.0-arm64.AppImage`
  ```bash
  chmod +x VPN-Builder-1.1.0-x64.AppImage
  ./VPN-Builder-1.1.0-x64.AppImage
  ```
  > На Ubuntu 22.04/24.04 для запуска AppImage может потребоваться `sudo apt install libfuse2` (или запуск с `--appimage-extract-and-run`). Если система ограничивает user namespaces, добавьте флаг `--no-sandbox`.

- **Debian / Ubuntu / Linux Mint / Pop!_OS / Kali (`.deb`):**
  - `VPN-Builder-1.1.0-x64.deb` / `VPN-Builder-1.1.0-arm64.deb`
  ```bash
  sudo apt install ./VPN-Builder-1.1.0-x64.deb
  ```

- **Fedora / RHEL / CentOS / Rocky / AlmaLinux / openSUSE (`.rpm`):**
  - `VPN-Builder-1.1.0-x64.rpm` / `VPN-Builder-1.1.0-arm64.rpm`
  ```bash
  # Fedora / RHEL / Rocky
  sudo dnf install ./VPN-Builder-1.1.0-x64.rpm

  # openSUSE
  sudo zypper install ./VPN-Builder-1.1.0-x64.rpm
  ```

- **Arch Linux / Manjaro / EndeavourOS / CachyOS (`.pacman`):**
  - `VPN-Builder-1.1.0-x64.pacman` / `VPN-Builder-1.1.0-arm64.pacman`
  ```bash
  sudo pacman -U VPN-Builder-1.1.0-x64.pacman
  ```

- **Любой другой дистрибутив (Gentoo, NixOS, Void, Slackware и др. — `.tar.gz`):**
  - `VPN-Builder-1.1.0-x64.tar.gz` / `VPN-Builder-1.1.0-arm64.tar.gz`
  ```bash
  tar -xzf VPN-Builder-1.1.0-x64.tar.gz
  cd VPN-Builder-1.1.0-x64
  ./vpn-builder
  ```

> **Системный прокси на Linux:** автоматическое переключение системного прокси поддерживается в **GNOME / Cinnamon / MATE** (`gsettings`) и **KDE Plasma 5/6** (`kwriteconfig`). В минималистичных оконных менеджерах (i3, Sway, Hyprland и др.) используйте готовую ссылку подписки в Hiddify, Nekoray или v2rayN.

## Клиенты для подключения после настройки

После завершения мастера вы получите ссылку вида `https://<ваш-домен>.gcorecdn.com/<securePath>/gcore` и QR-код:
- **Android / iOS:** Happ, Hiddify, v2rayNG
- **Windows / macOS:** Happ, Hiddify, v2rayN (рекомендуется для повседневной работы в TUN-режиме)
- **Linux:** Hiddify, Nekoray / Nekobox, v2rayN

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

# Linux (AppImage, deb, rpm, pacman, tar.gz — x64 + arm64)
npm run dist:linux
```

Скрипт `npm run prepare-assets` автоматически скачивает актуальный бинарник `sing-box` и бандл `BPB-Worker-Panel v5.1.1`.

## Безопасность

- Все ключи пользователя (`UUID`, `Trojan`, `securePath`, OAuth-сессия Cloudflare) генерируются локально на его компьютере и хранятся только в системной папке данных приложения:
  - **Windows:** `%APPDATA%\vpn-builder-app`
  - **macOS:** `~/Library/Application Support/vpn-builder-app`
  - **Linux:** `~/.config/vpn-builder-app`
