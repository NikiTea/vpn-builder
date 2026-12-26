import React from 'react';
import { motion } from 'motion/react';
import { Check, Copy, Layers, Plus, Power, RefreshCw } from 'lucide-react';
import type { ProfileOverviewItem, ProxyStatus } from '../../shared/types';
import { MOTION_SPRING_PRESS, MOTION_TAB } from './lib/motionTokens';

export interface AllVpnTabProps {
  profiles: ProfileOverviewItem[];
  loading: boolean;
  status: ProxyStatus | null;
  busy: boolean;
  copiedKey: string | null;
  onRefresh: () => void;
  onStartCombined: () => void;
  onStopVpn: () => void;
  onCopyCombinedSub: () => void;
  onSwitchProfile: (id: string) => void;
  onAddProfile: () => void;
  onCopyText: (key: string, value: string) => void;
}

export function AllVpnTab({
  profiles,
  loading,
  status,
  busy,
  copiedKey,
  onRefresh,
  onStartCombined,
  onStopVpn,
  onCopyCombinedSub,
  onSwitchProfile,
  onAddProfile,
  onCopyText,
}: AllVpnTabProps) {
  const readyProfiles = profiles.filter((p) => p.ready);
  const totalNodes = readyProfiles.reduce((acc, p) => acc + p.nodesCount, 0);
  const combinedRunning = Boolean(status?.myVpnRunning && status?.combinedActive);
  const anyRunning = Boolean(status?.myVpnRunning || status?.reconnecting || status?.systemProxyEnabled);

  return (
    <motion.div
      key="final-all-vpn"
      className="stage"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={MOTION_TAB}
    >
      <section className="ds-card" data-desktop="">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Layers size={18} />
              Общий VPN (все аккаунты вместе)
            </h2>
            <p className="ds-subtitle">
              Объединяет все ваши готовые профили Cloudflare + Gcore в один туннель с авто-переключением (urltest). Если один аккаунт упрётся в лимит — трафик автоматически уйдёт на другой. У каждого профиля остаются свои отдельные API-доступы.
            </p>
          </div>
          <div className="ds-actions">
            <button className="ds-btn" disabled={loading || busy} onClick={onRefresh}>
              <RefreshCw size={14} />
              Обновить
            </button>
            <button className="ds-btn" disabled={busy} onClick={onAddProfile}>
              <Plus size={14} />
              Добавить аккаунт
            </button>
          </div>
        </div>

        <div className="kv-row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className={`badge ${combinedRunning ? 'ok' : ''}`}>
              <span className={`dot ${combinedRunning ? 'status-dot-pulse' : ''}`} />
              {combinedRunning ? 'Общий VPN активен' : anyRunning ? 'Активен одиночный профиль' : 'Отключён'}
            </span>
            <span className="muted" style={{ fontSize: 13 }}>
              Готово аккаунтов: <strong>{readyProfiles.length}</strong> из {profiles.length} · Всего серверов в пуле: <strong>{totalNodes}</strong>
            </span>
          </div>
          <div className="row-wrap">
            {combinedRunning ? (
              <motion.button
                className="danger"
                disabled={busy}
                whileTap={{ scale: 0.97 }}
                transition={MOTION_SPRING_PRESS}
                onClick={onStopVpn}
              >
                <Power size={14} />
                Отключить общий VPN
              </motion.button>
            ) : (
              <motion.button
                className="primary"
                disabled={busy || readyProfiles.length === 0}
                whileTap={{ scale: 0.97 }}
                transition={MOTION_SPRING_PRESS}
                onClick={onStartCombined}
              >
                <Power size={14} />
                Запустить общий VPN ({readyProfiles.length})
              </motion.button>
            )}
            <button
              className="ds-btn"
              disabled={busy || readyProfiles.length === 0}
              onClick={onCopyCombinedSub}
            >
              {copiedKey === 'combined-sub' ? <Check size={14} /> : <Copy size={14} />}
              {copiedKey === 'combined-sub' ? 'Скопировано для Hiddify' : 'Общая подписка (Hiddify)'}
            </button>
          </div>
        </div>
      </section>

      <section className="ds-card" data-desktop="">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">Все ваши профили и аккаунты</h2>
            <p className="ds-subtitle">
              Каждый профиль изолирован (свой Cloudflare OAuth / API-токен, свой Pages и Gcore-домен).
            </p>
          </div>
        </div>

        <div style={{ display: 'grid', gap: 10 }}>
          {profiles.map((p, idx) => (
            <div
              key={p.id}
              className="kv-row"
              style={{
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
                padding: '12px 14px',
                border: p.active ? '1px solid rgba(59, 130, 246, 0.55)' : undefined,
              }}
            >
              <div style={{ display: 'grid', gap: 4, minWidth: 220 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong>{idx + 1}. {p.label}</strong>
                  {p.active && <span className="badge ok">Активный</span>}
                  <span className={`badge ${p.ready ? 'ok' : 'warn'}`}>
                    {p.ready ? `Готов · ${p.nodesCount} IP` : 'Не завершён'}
                  </span>
                </div>
                <span className="muted mono" style={{ fontSize: 12 }}>
                  {p.gcoreDomain ? p.gcoreDomain : p.mainDomain ? `${p.mainDomain} (нужен Gcore)` : 'Мастер не пройден'}
                </span>
              </div>

              <div className="row-wrap">
                {p.subscriptionUrl && (
                  <button
                    className="ds-btn ds-btn-ghost"
                    disabled={busy}
                    onClick={() => onCopyText(`prof-sub-${p.id}`, p.subscriptionUrl!)}
                  >
                    {copiedKey === `prof-sub-${p.id}` ? <Check size={14} /> : <Copy size={14} />}
                    {copiedKey === `prof-sub-${p.id}` ? 'Скопировано' : 'Подписка'}
                  </button>
                )}
                {!p.active && (
                  <button
                    className="ds-btn ds-btn-primary"
                    disabled={busy}
                    onClick={() => onSwitchProfile(p.id)}
                  >
                    Переключиться
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </motion.div>
  );
}
