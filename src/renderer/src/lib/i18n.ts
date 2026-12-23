import type { AppLocale, LanguagePref, ThemePref } from '../../../shared/types';

export function resolveLocale(pref: LanguagePref = 'auto', systemLocale?: string): AppLocale {
  if (pref === 'ru' || pref === 'en') return pref;
  const raw =
    systemLocale ??
    (typeof navigator !== 'undefined' ? navigator.language || navigator.languages?.[0] || 'ru' : 'ru');
  return raw.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

export function resolveTheme(pref: ThemePref = 'dark'): 'dark' | 'light' {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

export const I18N = {
  ru: {
    navNodes: 'Подключение и Gcore IP',
    navAccess: 'Данные и доступы',
    navSecurity: 'Безопасность и шифрование',
    navRouting: 'Маршрутизация',
    navBackup: 'Резервная копия и обновления',
    appSectionTitle: 'Приложение и обновления',
    appSectionSub: 'Поведение окна в трее, язык, тема, уведомления и проверка новых версий.',
    checkUpdates: 'Проверить обновления',
    checking: 'Проверяем…',
    installUpdate: 'Скачать и установить',
    downloading: 'Скачиваем…',
    upgradeBpb: 'Обновить BPB воркер',
    upgradingBpb: 'Обновляем BPB…',
    exportDiag: 'Собрать диагностический бандл',
    languageLabel: 'Язык интерфейса',
    langAuto: 'Авто (язык устройства)',
    langRu: 'Русский',
    langEn: 'English',
    themeLabel: 'Тема оформления',
    themeDark: 'Тёмная',
    themeLight: 'Светлая',
    themeSystem: 'Как в системе',
    notificationsTitle: 'Нативные уведомления ОС',
    notificationsDesc: 'Уведомлять о смене IP, сбое узла, переключении профиля и критических обновлениях.',
    hotkeyLabel: 'Глобальная горячая клавиша вкл/выкл VPN',
    hotkeyPlaceholder: 'CommandOrControl+Shift+V (пусто — выкл.)',
    directAppsLabel: 'Исключения по приложениям (напрямую, до 100)',
    directAppsHint: 'Имена процессов (например, steam.exe) или полные пути. По одному в строке.',
    pickApp: 'Выбрать программу…',
    saveApps: 'Сохранить приложения',
    killSwitchTitle: 'Системный Kill Switch (фаервол ОС)',
    killSwitchDesc: 'Блокирует исходящий трафик вне туннеля через WFP/pf/nftables (требуются права администратора).',
    failoverIpTitle: 'Автоподбор Gcore IP при сбое',
    failoverIpDesc: 'При ошибках 403/503/EOF автоматически сканирует и переключает VPN на рабочий узел.',
    failoverProfileTitle: 'Переключать профиль, если текущий умер',
    failoverProfileDesc: 'Если рабочие IP не найдены — автоматически переключает на другой готовый профиль.',
    minimizeToTrayTitle: 'Сворачивать в системный трей при закрытии окна',
    minimizeToTrayDesc: 'VPN продолжит работать в фоне при закрытии главного окна.',
    autoStartTitle: 'Запускать вместе с системой (свёрнутым в трей)',
    autoStartDesc: 'Автоматический старт приложения при входе в ОС.',
    diagCardTitle: 'Диагностика',
    diagCardDesc: 'Сохранит обезличенные логи, версии компонентов и результаты последних тестов в один ZIP-файл (без ключей и паролей).',
    bpbCardTitle: 'Обновление BPB Worker',
    bpbCardDesc: 'Скачает последнюю версию BPB Panel и задеплоит её с сохранением ваших настроек. При ошибке выполнится откат.',
  },
  en: {
    navNodes: 'Connection & Gcore IP',
    navAccess: 'Credentials & Access',
    navSecurity: 'Security & Encryption',
    navRouting: 'Routing',
    navBackup: 'Backup & Updates',
    appSectionTitle: 'App & Updates',
    appSectionSub: 'Tray behavior, language, theme, notifications and update checks.',
    checkUpdates: 'Check for updates',
    checking: 'Checking…',
    installUpdate: 'Download & install',
    downloading: 'Downloading…',
    upgradeBpb: 'Upgrade BPB Worker',
    upgradingBpb: 'Upgrading BPB…',
    exportDiag: 'Export diagnostic bundle',
    languageLabel: 'Interface language',
    langAuto: 'Auto (device language)',
    langRu: 'Русский',
    langEn: 'English',
    themeLabel: 'Theme',
    themeDark: 'Dark',
    themeLight: 'Light',
    themeSystem: 'System',
    notificationsTitle: 'Native OS notifications',
    notificationsDesc: 'Notify on IP switch, node failures, profile failover and critical updates.',
    hotkeyLabel: 'Global VPN toggle hotkey',
    hotkeyPlaceholder: 'CommandOrControl+Shift+V (empty to disable)',
    directAppsLabel: 'Excluded apps (direct, up to 100)',
    directAppsHint: 'Process names (e.g. steam.exe) or full paths, one per line.',
    pickApp: 'Browse app…',
    saveApps: 'Save apps',
    killSwitchTitle: 'OS Firewall Kill Switch',
    killSwitchDesc: 'Blocks outbound traffic outside the tunnel via WFP/pf/nftables (requires administrator rights).',
    failoverIpTitle: 'Auto-switch Gcore IP on failure',
    failoverIpDesc: 'Automatically scans and switches to a healthy node when 403/503/EOF occurs.',
    failoverProfileTitle: 'Failover to another profile if dead',
    failoverProfileDesc: 'Switches to another ready profile when no healthy Gcore IP is found.',
    minimizeToTrayTitle: 'Minimize to system tray on close',
    minimizeToTrayDesc: 'Keep VPN running in the background when the window is closed.',
    autoStartTitle: 'Launch at system startup (hidden in tray)',
    autoStartDesc: 'Start the app automatically when you sign in.',
    diagCardTitle: 'Diagnostics',
    diagCardDesc: 'Saves redacted logs, component versions and recent test results into a single ZIP (no secrets or keys).',
    bpbCardTitle: 'BPB Worker Upgrade',
    bpbCardDesc: 'Downloads the latest BPB Panel and redeploys without losing settings. Rolls back automatically on error.',
  },
} as const;

export type I18nStrings = (typeof I18N)[AppLocale];
