import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { BuilderState, ProxyStatus } from '../../../shared/types';
import type { I18nStrings } from '../lib/i18n';
import { MOTION_DISCLOSURE } from '../lib/motionTokens';

export interface TelegramProxyCardProps {
  tr: I18nStrings;
  state: BuilderState | null;
  status: ProxyStatus | null;
  vpnReady: boolean;
  noNodes: boolean;
  busy: boolean;
  action: string;
  tgDetailsOpen: boolean;
  tgLan: boolean;
  tgHost: string;
  tgPort: number;
  tgSocksLink: string;
  tgQrDataUrl: string;
  copiedKey: string | null;
  onSetTgDetailsOpen: (open: boolean) => void;
  onSetTgLan: (lan: boolean) => void;
  onToggleTgProxy: () => void;
  onOpenTgExternal: () => void;
  onCopy: (key: string, value: string) => void;
}

export function TelegramProxyCard({
  tr,
  state,
  status,
  vpnReady,
  noNodes,
  busy,
  action,
  tgDetailsOpen,
  tgLan,
  tgHost,
  tgPort,
  tgSocksLink,
  tgQrDataUrl,
  copiedKey,
  onSetTgDetailsOpen,
  onSetTgLan,
  onToggleTgProxy,
  onOpenTgExternal,
  onCopy,
}: TelegramProxyCardProps) {
  return (
    <section className="card tg-home-card" aria-label={tr.tgCardTitle} data-desktop="">
      <div className="tg-home-top">
        <div className="tg-home-meta">
          <strong>{tr.tgCardTitle}</strong>
          <span className={`tg-status-pill ${status?.tgProxyRunning ? 'is-on' : 'is-off'}`}>
            <span className={`tg-status-dot ${status?.tgProxyRunning ? 'status-dot-pulse' : ''}`} />
            {status?.tgProxyRunning ? tr.tgStatusOn : tr.tgStatusOff}
          </span>
        </div>
        <div className="row-wrap">
          <button
            type="button"
            className={`sm ${status?.tgProxyRunning ? 'danger' : 'primary'}`}
            aria-busy={busy && action === 'telegram'}
            disabled={busy || ((!vpnReady || noNodes) && !status?.tgProxyRunning)}
            onClick={onToggleTgProxy}
          >
            {status?.tgProxyRunning ? tr.tgStopBtn : tr.tgStartBtn}
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost sm"
            aria-expanded={tgDetailsOpen}
            onClick={() => onSetTgDetailsOpen(!tgDetailsOpen)}
          >
            <span>{tgDetailsOpen ? tr.tgHideDetailsBtn : tr.tgDetailsBtn}</span>
            {tgDetailsOpen ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {tgDetailsOpen && (
          <motion.div
            key="tg-home-details"
            className="tg-home-details"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={MOTION_DISCLOSURE}
            style={{ overflow: 'hidden' }}
          >
            <p className="muted">{tr.tgDescription}</p>
            <div className="kv-row mono">
              <span>
                {tgHost}:{tgPort}
              </span>
              <span className="muted">
                {state?.tgProxyUser || '—'} / {state?.tgProxyPass || '—'}
              </span>
            </div>
            <label className="row" style={{ gap: 8, cursor: 'pointer', fontSize: 13 }}>
              <input
                type="checkbox"
                checked={tgLan}
                disabled={busy || status?.tgProxyRunning}
                onChange={(e) => onSetTgLan(e.target.checked)}
              />
              <span>
                {tr.tgLanLabel}{' '}
                {status?.tgProxyLanIp ? <span className="mono">({status.tgProxyLanIp})</span> : null}
              </span>
            </label>
            <div className="row-wrap">
              <button
                type="button"
                className="sm"
                disabled={!status?.tgProxyRunning}
                onClick={onOpenTgExternal}
              >
                {tr.tgOpenBtn}
              </button>
              <button type="button" className="sm" onClick={() => onCopy('tgsocks', tgSocksLink)}>
                {copiedKey === 'tgsocks' ? tr.copied : tr.tgCopyLinkBtn}
              </button>
            </div>
            <AnimatePresence initial={false}>
              {status?.tgProxyRunning && tgLan && (
                <motion.div
                  key="tg-qr-block"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={MOTION_DISCLOSURE}
                  style={{ overflow: 'hidden' }}
                >
                  {status.tgProxyLanIp && tgQrDataUrl ? (
                    <div className="row" style={{ alignItems: 'center', gap: 14 }}>
                      <div className="qr-wrap">
                        <img src={tgQrDataUrl} alt={tr.tgQrAlt} width={130} height={130} />
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {tr.tgQrHint}
                      </div>
                    </div>
                  ) : !status.tgProxyLanIp ? (
                    <div className="alert warn">{tr.tgNoLanWarn}</div>
                  ) : null}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
