import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { IpcResult } from '../../../shared/ipc';
import { useI18n } from '../lib/i18nContext';

interface Props {
  id: string;
  project: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}
export function RemoveVpn({ id, project, busy, setBusy }: Props) {
  const en = useI18n().locale === 'en';
  const [plan, setPlan] = useState<IpcResult<'profiles:cleanup'>>();
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const run = async (execute: boolean) => {
    setBusy(true);
    setError('');
    try {
      const result = await window.vpnApi.cleanupProfile(id, execute ? name : undefined, execute ? token : undefined);
      setPlan(result);
      if (!result.ok) setError(result.error || 'Error');
      if (result.completed) {
        const local = await window.vpnApi.deleteProfile(id);
        if (!local.ok || local.error) setError(local.error || (en ? 'Remove the local profile manually.' : 'Удалите локальный профиль вручную.'));
      }
    } catch {
      setError(en ? 'Check the provider dashboards before retrying.' : 'Перед повтором проверьте состояние ресурсов в кабинетах провайдеров.');
    } finally {
      setToken('');
      setName('');
      setBusy(false);
    }
  };
  return <details className="card remove-vpn remove-vpn-danger" onToggle={event => {
    if (!event.currentTarget.open) { setToken(''); setName(''); setPlan(undefined); setError(''); }
  }}>
    <summary className="remove-vpn-summary"><Trash2 size={16} aria-hidden="true" /> {en ? 'Delete my VPN' : 'Удалить мой VPN'} · {project}</summary>
    <div className="guest-body" aria-busy={busy}>
      <p className="muted">{en ? 'Disconnect first. Only resources recorded at creation on this PC can be removed. The local profile is removed last. External backups remain.' :
        'Сначала отключите VPN. Можно удалить только ресурсы, создание которых записано на этом ПК. Локальный профиль удаляется последним. Внешние копии сохранятся.'}</p>
      <button type="button" className="ds-btn" disabled={busy || plan?.completed} onClick={() => void run(false)}>
        {en ? 'Preview deletion' : 'Показать план удаления'}
      </button>
      {busy && <p role="status">{en ? 'Checking…' : 'Проверяем…'}</p>}
      {error && <p role="alert" className="err">{error}</p>}
      {!!plan?.skipped.length && <p style={{ overflowWrap: 'anywhere' }}>
        {en ? 'Keep and review manually: ' : 'Останутся для ручной проверки: '}{plan.skipped.join(', ')}
      </p>}
      {plan?.ok && !plan.completed && <>
        <ul style={{ overflowWrap: 'anywhere' }}>{plan.items.map(item => <li key={item}>{item}</li>)}
          <li>{en ? 'Local profile and sign-in data' : 'Локальный профиль и данные входа'}</li>
        </ul>
        {plan.needsToken && <label className="field">{en ? 'Gcore API token (used once)' : 'API-токен Gcore (без сохранения)'}
          <input type="password" autoComplete="off" className="ds-input" value={token} disabled={busy}
            onChange={event => setToken(event.target.value)} />
        </label>}
        <label className="field">{en ? 'Type the project name' : 'Введите имя проекта'} · {project}
          <input className="ds-input" autoComplete="off" value={name} disabled={busy} onChange={e => setName(e.target.value)} />
        </label>
        <button type="button" className="danger" disabled={busy || name !== project || !name || (plan.needsToken && !token.trim())}
          onClick={() => void run(true)}>{en ? 'Verify and confirm deletion…' : 'Проверить и подтвердить удаление…'}</button>
      </>}
    </div>
  </details>;
}
