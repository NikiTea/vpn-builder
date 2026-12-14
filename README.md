# VPN Builder — сборщик личного бесплатного VPN

Настольное приложение для Windows 11 и macOS, которое по шагам помогает другу поднять **собственный** бесплатный VPN (Cloudflare Pages + BPB Worker v5.1.1 + домен DigitalPlat + Gcore Free CDN) и сразу получить готовую ссылку подписки + QR-код для **Happ**, **Hiddify**, **v2rayN**, **v2rayNG**.

## Зачем нужен временный прокси владельца внутри приложения

Регистрация в Cloudflare и особенно в Gcore с российского IP часто режется, а на этапе создания Gcore-ресурса важны чистые куки и зарубежный IP. Поэтому приложение запускает встроенный `sing-box` с временным ключом владельца **только для изолированного браузера внутри окна мастера**.

**Ограничение прокси владельца (белый список на клиенте):**
- Внутри мастера открываются только домены регистрации: Cloudflare, DigitalPlat, Gcore, GitHub и их капчи/OAuth.
- YouTube, соцсети и сторонние сайты через временный прокси заблокированы на уровне `webRequest` в Electron и правил маршрутизации `sing-box`.
- На финальном шаге (или при закрытии) временный прокси автоматически выключается.
- **Важно по безопасности:** параметры временного ключа зашиваются в собранный `.exe`/`.dmg` на клиенте (`src/main/bootstrap.generated.ts`), поэтому технически опытный пользователь может извлечь их из бинарника. Раздавайте сборку только тем, кому доверяете.

## Как собрать приложение владельцу (Windows)

1. Скопируйте `.env.example` в `.env` (файл `.env` добавлен в `.gitignore`):
   ```env
   BOOTSTRAP_SERVER=92.223.84.84
   BOOTSTRAP_PORT=443
   BOOTSTRAP_UUID=<ваш_vlUUID_из_bpb-state.json>
   BOOTSTRAP_SNI=<ваш_домен_gcorecdn.com>
   BOOTSTRAP_HOST=<ваш_домен_gcorecdn.com>
   BOOTSTRAP_PATH=/vl/gcore
   ```
   > Значения берутся из вашей рабочей подписки или из `bpb-state.json` проекта `weather-notes-cf`. Никогда не коммитьте `.env`.
2. Установите зависимости (с разрешением postinstall-скриптов для Electron и esbuild):
   ```powershell
   npm install --foreground-scripts
   ```
3. Запустите сборку под Windows:
   ```powershell
   npm run dist:win
   ```
   Готовый установщик и portable `.exe` появятся в папке `release/`.

## Сборка под macOS (`.dmg` для Apple Silicon и Intel)

В репозитории настроен workflow [`.github/workflows/build.yml`](.github/workflows/build.yml), который бесплатно собирает образы под Windows и macOS на раннерах GitHub Actions:

1. В настройках GitHub-репозитория (`Settings → Secrets and variables → Actions`) добавьте секреты `BOOTSTRAP_SERVER`, `BOOTSTRAP_PORT`, `BOOTSTRAP_UUID`, `BOOTSTRAP_SNI`, `BOOTSTRAP_HOST`, `BOOTSTRAP_PATH`.
2. Запустите `Build Desktop Apps` во вкладке **Actions** (или сделайте `push` в `main`).
3. Скачайте готовые `.dmg` из артефактов сборки.

**Примечание для macOS (неподписанное приложение):**
Так как `.dmg` не подписан сертификатом Apple Developer, после переноса `VPN Builder.app` в «Программы» друг может увидеть предупреждение Gatekeeper («приложение повреждено» или «неизвестный разработчик»). Нужно один раз выполнить в Терминале:
```bash
xattr -cr "/Applications/VPN Builder.app"
```
И после этого открыть приложение.

## Какие клиенты использовать после настройки

Приложение включает встроенную кнопку **«Запустить мой VPN»** (системный прокси без прав администратора) для быстрой проверки, но для ежедневной работы лучше вставить полученную ссылку подписки в профильный VPN-клиент:
- **Android / iOS:** Happ, Hiddify, v2rayNG
- **Windows / macOS:** Happ, v2rayN, Hiddify

## Лицензии сторонних компонентов

В процессе сборки автоматически загружаются `sing-box` (GPL-3.0) и бандл `BPB Worker Panel` v5.1.1 (GPL-3.0). Они не хранятся в git-репозитории и скачиваются скриптами `scripts/fetch-singbox.mjs` и `scripts/fetch-worker.mjs`.
