import { useState } from 'react';
import type { VpnRecovery } from '../../../shared/types';
import { useI18n } from '../lib/i18nContext';

export function RecoveryDetails({ report }: { report: VpnRecovery }) {
  const { locale } = useI18n();
  const [copy, setCopy] = useState('');
  const en = report.language === 'en' || locale === 'en';
  const reason = {
    network: en ? 'Network connection restored' : 'Связь восстановлена',
    'backup-route': en ? 'Started a backup connection' : 'Запущено резервное подключение',
    'process-exit': en ? 'VPN process stopped unexpectedly' : 'VPN-процесс неожиданно остановился',
    'backup-node': en ? 'Switched to a backup node' : 'Выбран резервный узел',
    'port-busy': en ? 'Local listen port is in use' : 'Локальный порт занят',
    startup: en ? 'VPN startup failed' : 'Не удалось запустить VPN',
  }[report.scenario];
  const status = {
    retrying: en ? 'Reconnecting…' : 'Переподключаемся…',
    checking: en ? 'Checking traffic through the VPN…' : 'Проверяем передачу данных через VPN…',
    verified: en ? 'VPN connection verified' : 'Соединение через VPN подтверждено',
    unconfirmed: en
      ? 'VPN is running. The check did not confirm connectivity.'
      : 'VPN запущен. Проверка не подтвердила передачу данных.',
    stopped: reason,
  }[report.phase];
  const facts = `${[reason, en ? 'Mode' : 'Режим'].join(' · ')}: ${report.mode.toUpperCase()}`;

  async function copyReport() {
    const text = [
      `VPN Builder ${report.version}`,
      report.scenario,
      report.mode,
      report.phase,
      `attempt=${report.attempt}`,
      `elapsedMs=${report.elapsedMs}`,
    ].join('\n');
    const ok = await window.vpnApi.copyText(text).catch(() => false);
    setCopy(ok ? (en ? 'Copied' : 'Скопировано') : en ? 'Copy failed' : 'Не удалось скопировать');
  }

  return (
    <div className="recovery-details">
      <p role="status">{status}</p>
      <details>
        <summary>{en ? 'Details' : 'Подробнее'}</summary>
        <div className="inside">
          <p>
            {facts}
            {report.attempt > 0 && ` · ${en ? 'Attempt ' : 'Попытка '}${report.attempt}`}
          </p>
          <div className="row-wrap">
            <button type="button" className="sm" onClick={() => void copyReport()}>
              {en ? 'Copy report' : 'Скопировать отчёт'}
            </button>
            {copy && <span role="status" className="muted">{copy}</span>}
          </div>
        </div>
      </details>
    </div>
  );
}
