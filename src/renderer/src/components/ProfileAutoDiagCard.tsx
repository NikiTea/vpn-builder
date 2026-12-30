import { UtilityDialog } from './UtilityDialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, RefreshCw, Sparkles, Activity, ArrowUpRight, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import type { BuilderState, CfAccountHealthResult } from '../../../shared/types';
import { evaluateProfileAutoDiag, type AutoDiagSummary } from '../lib/autoDiag';
import { useI18n } from '../lib/i18nContext';

interface ProfileAutoDiagCardProps {
  profileId: string;
  state: BuilderState | null;
  ready: boolean;
  busy: boolean;
  vpnRunning: boolean;
  autoRunToken: number;
  onSelectNode: (tag: string) => void;
}

export function ProfileAutoDiagCard({
  profileId,
  state,
  ready,
  busy,
  vpnRunning,
  autoRunToken,
  onSelectNode,
}: ProfileAutoDiagCardProps) {
  const { locale } = useI18n();
  const en = locale === 'en';
  const [visible, setVisible] = useState(false);
  const [running, setRunning] = useState(false);
  const [tuningDpi, setTuningDpi] = useState(false);
  const [checkingAccount, setCheckingAccount] = useState(false);
  const [accountHealth, setAccountHealth] = useState<CfAccountHealthResult | null>(null);
  const [summary, setSummary] = useState<AutoDiagSummary | null>(null);
  const runIdRef = useRef(0);
  const lastAutoTokenRef = useRef(0);

  const gcoreDomain = state?.gcoreDomain?.trim() || '';
  const securePath = state?.securePath?.trim() || '';
  const nodes = state?.nodes ?? [];
  const tlsFragment = state?.tlsFragment;

  const runAccountCheck = useCallback(async () => {
    setCheckingAccount(true);
    try {
      const res = await window.vpnApi.checkCfAccountHealth();
      setAccountHealth(res);
      return res;
    } catch (err) {
      const fallback: CfAccountHealthResult = {
        ok: false,
        status: 'error',
        detail: err instanceof Error ? err.message : String(err),
      };
      setAccountHealth(fallback);
      return fallback;
    } finally {
      setCheckingAccount(false);
    }
  }, []);

  const runCheck = useCallback(async () => {
    if (!gcoreDomain || !securePath || nodes.length === 0) return;
    const id = ++runIdRef.current;
    setVisible(true);
    setRunning(true);
    setAccountHealth(null);
    try {
      const sampleNodes = nodes.slice(0, 12);
      const [subRes, nodeRes] = await Promise.allSettled([
        window.vpnApi.testSub(gcoreDomain, securePath),
        window.vpnApi.probeNodes(sampleNodes, gcoreDomain),
      ]);
      if (id !== runIdRef.current) return;
      const evaluated = evaluateProfileAutoDiag({
        subResult: subRes.status === 'fulfilled' ? subRes.value : null,
        nodeResults: nodeRes.status === 'fulfilled' && Array.isArray(nodeRes.value) ? nodeRes.value : [],
        nodes,
        tlsFragment,
        locale,
      });
      setSummary(evaluated);
    } finally {
      if (id === runIdRef.current) setRunning(false);
    }
  }, [gcoreDomain, securePath, nodes, tlsFragment, locale]);

  // Reset summary when profile changes
  useEffect(() => {
    runIdRef.current++;
    setRunning(false);
    setVisible(false);
    setSummary(null);
    setAccountHealth(null);
  }, [profileId, gcoreDomain]);

  // Auto-run once right after completing setup of a new profile (wizard step 1..3 -> step 4)
  useEffect(() => {
    if (autoRunToken <= 0 || autoRunToken === lastAutoTokenRef.current) return;
    if (!ready || !gcoreDomain || !securePath || nodes.length === 0) return;
    lastAutoTokenRef.current = autoRunToken;
    if (!vpnRunning) {
      void runCheck();
    }
  }, [autoRunToken, ready, gcoreDomain, securePath, nodes.length, vpnRunning, runCheck]);

  const handleAutoTuneDpi = async () => {
    if (tuningDpi || busy) return;
    setTuningDpi(true);
    try {
      const res = await window.vpnApi.autoTuneDpi();
      if (res.ok && res.applied) {
        toast.success(
          en
            ? `Working DPI mode applied (${res.applied.tlsFragment} / ${res.applied.utlsFingerprint})`
            : `Подобран рабочий DPI-режим (${res.applied.tlsFragment} / ${res.applied.utlsFingerprint})`
        );
        void runCheck();
      } else if (res.error) {
        toast.error(res.error);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setTuningDpi(false);
    }
  };

  if (!ready || !gcoreDomain || !securePath) return null;

  return (
    <>
      <div className="row-wrap home-quick-check">
        <button
          type="button"
          className="ds-btn ds-btn-ghost sm"
          disabled={busy || running || !nodes.length} aria-haspopup="dialog"
          onClick={() => void runCheck()}
        >
          <span className="check-symbol"><Activity size={18} aria-hidden="true" /></span>
          <span>
            {en ? 'Quick diagnostics' : 'Быстрая автодиагностика'}
            <small>{en ? 'Ping, DPI and blocking' : 'Пинг, DPI и блокировки'}</small>
          </span>
          <ArrowUpRight className="tw:ml-auto" size={16} aria-hidden="true" />
        </button>
      </div>
      {visible && <UtilityDialog label={en ? 'Quick diagnostics' : 'Быстрая автодиагностика'} onDismiss={() => setVisible(false)}>
    <section
      className="ds-card profile-check"
      aria-labelledby="profile-autodiag-title"
    >
      <div className="ds-card-header">
        <div>
          <h2 id="profile-autodiag-title" className="sr-only">{en ? 'Profile' : 'Профиль'}</h2>
          <p className="ds-subtitle">
            {running
              ? en ? 'Checking blocks, lowest ping and DPI…' : 'Проверяем блокировки, минимальный пинг и DPI…'
              : summary?.allOk
                ? en ? 'Everything looks ready to connect.' : 'Всё готово к стабильному подключению.'
                : en ? 'Some issues detected — quick actions below.' : 'Найдены замечания — быстрые действия ниже.'}
          </p>
        </div>
        <div className="row-wrap">
          <button
            type="button"
            className="ds-btn ds-btn-ghost sm"
            disabled={running || tuningDpi || busy}
            aria-label={en ? 'Re-run check' : 'Повторить проверку'}
            onClick={() => void runCheck()}
          >
            <RefreshCw size={13} className={running ? 'spin' : ''} aria-hidden="true" />
          </button>
        </div>
      </div>

      {!running && summary && (
        <ul className="check-results">
          {summary.rows.map((row) => (
            <li key={row.id}>
              {row.level === 'ok' ? (
                <CheckCircle2 size={15} aria-hidden="true" />
              ) : row.level === 'warn' ? (
                <AlertTriangle size={15} aria-hidden="true" />
              ) : (
                <XCircle size={15} aria-hidden="true" />
              )}
              <div>
                <strong>{row.title}:</strong> <span className="muted">{row.detail}</span>
              </div>
            </li>
          ))}
          {(checkingAccount || accountHealth) && (
            <li>
              {checkingAccount ? (
                <RefreshCw size={15} className="spin" aria-hidden="true" />
              ) : accountHealth?.ok ? (
                <CheckCircle2 size={15} aria-hidden="true" />
              ) : accountHealth?.status === 'banned' ? (
                <XCircle size={15} aria-hidden="true" />
              ) : (
                <AlertTriangle size={15} aria-hidden="true" />
              )}
              <div>
                <strong>{en ? 'Cloudflare account' : 'Аккаунт Cloudflare'}:</strong>{' '}
                <span className="muted">
                  {checkingAccount
                    ? en ? 'Deploying empty test worker to check for bans…' : 'Проверяем через пустой тестовый воркер (на бан/ограничения)…'
                    : accountHealth?.status === 'banned'
                      ? `${en ? 'ACCOUNT BANNED / RESTRICTED: ' : 'ВОЗМОЖЕН БАН / ОГРАНИЧЕНИЕ АККАУНТА: '}${accountHealth.detail}`
                      : accountHealth?.detail}
                </span>
              </div>
            </li>
          )}
        </ul>
      )}

      {summary && !running && (
        <div className="row-wrap">
          {summary.bestNode?.tag && state?.selectedNodeTag !== summary.bestNode.tag && (
            <button
              type="button"
              className="ds-btn sm"
              disabled={busy || tuningDpi}
              onClick={() => { onSelectNode(summary.bestNode!.tag!); setVisible(false); }}
            >
              <Activity size={16} aria-hidden="true" />
              {en
                ? `Use fastest (${summary.bestNode.latencyMs} ms)`
                : `Выбрать самый быстрый (${summary.bestNode.latencyMs} мс)`}
            </button>
          )}
          <button
            type="button"
            className="ds-btn sm"
            disabled={busy || tuningDpi || checkingAccount}
            aria-busy={checkingAccount}
            onClick={() => void runAccountCheck()}
          >
            <ShieldAlert size={13} aria-hidden="true" />
            {checkingAccount
              ? en ? 'Checking Cloudflare…' : 'Проверяем аккаунт…'
              : en ? 'Check Cloudflare account' : 'Проверить аккаунт Cloudflare'}
          </button>
          {summary.suggestDpiTune && (
            <button
              type="button"
              className="ds-btn ds-btn-primary sm"
              disabled={busy || tuningDpi}
              aria-busy={tuningDpi}
              onClick={() => void handleAutoTuneDpi()}
            >
              <Sparkles size={13} aria-hidden="true" />
              {tuningDpi
                ? en ? 'Tuning DPI…' : 'Подбираем DPI…'
                : en ? 'Auto-tune DPI mode' : 'Подобрать DPI-режим'}
            </button>
          )}
        </div>
      )}
    </section>
      </UtilityDialog>}
    </>
  );
}
