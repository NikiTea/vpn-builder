<!-- severity: important -->
## Что нового в v1.3.4

### Обновления и установка на Windows
- **Автозакрытие VPN Builder при обновлении:** после запуска Windows-установщика приложение само корректно останавливает `sing-box` / системный прокси, освобождает single-instance lock и закрывается; NSIS-установщик также автоматически закрывает работающее приложение (мягко → принудительно) вместо окна «Не удалось закрыть VPN Builder».
- **Сохранение всех конфигов и профилей:** в `electron-builder.yml` явно зафиксировано `deleteAppDataOnUninstall: false` — профили, ключи и OAuth-токены в `%APPDATA%` сохраняются при обновлении.
- **Скачивание обновлений через локальный прокси при обрыве TLS:** `downloadAndVerifyUpdate` и загрузка `SHA256SUMS.txt` теперь автоматически повторяют запрос через запущенный локальный прокси (`sing-box`) при `Client network socket disconnected before secure TLS connection was established` и транзитных сетевых сбоях.
