import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, RefreshCw, Sparkles, Zap, X, ShieldAlert } from 'lucide-react';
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

  if (!visible) {
    return (
      <div className="row-wrap" style={{ justifyContent: 'center', marginTop: 8 }}>
        <button
          type="button"
          className="ds-btn ds-btn-ghost sm"
          disabled={busy || running}
          onClick={() => void runCheck()}
        >
          <Zap size={13} aria-hidden="true" />
          {en ? 'Quick profile check (ping, DPI, blocks)' : 'Быстрая автодиагностика (пинг, DPI, блоки)'}
        </button>
      </div>
    );
  }

  return (
    <section
      className="ds-card"
      aria-labelledby="profile-autodiag-title"
      style={{ marginTop: 12, padding: '12px 14px' }}
    >
      <div className="ds-card-header" style={{ marginBottom: 8 }}>
        <div>
          <h2 id="profile-autodiag-title" className="ds-title" style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Zap size={14} aria-hidden="true" />
            {en ? 'Profile auto-diagnostics' : 'Автодиагностика профиля'}
          </h2>
          <p className="ds-subtitle" style={{ fontSize: 12 }}>
            {running
              ? en ? 'Checking blocks, lowest ping and DPI…' : 'Проверяем блокировки, минимальный пинг и DPI…'
              : summary?.allOk
                ? en ? 'Everything looks ready to connect.' : 'Всё готово к стабильному подключению.'
                : en ? 'Some issues detected — quick actions below.' : 'Найдены замечания — быстрые действия ниже.'}
          </p>
        </div>
        <div className="row-wrap" style={{ gap: 4 }}>
          <button
            type="button"
            className="ds-btn ds-btn-ghost sm"
            disabled={running || tuningDpi || busy}
            aria-label={en ? 'Re-run check' : 'Повторить проверку'}
            onClick={() => void runCheck()}
          >
            <RefreshCw size={13} className={running ? 'spin' : ''} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost sm"
            aria-label={en ? 'Close' : 'Скрыть'}
            onClick={() => setVisible(false)}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      {summary && (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6, fontSize: 12.5 }}>
          {summary.rows.map((row) => (
            <li key={row.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              {row.level === 'ok' ? (
                <CheckCircle2 size={15} style={{ color: 'var(--ok, #22c55e)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              ) : row.level === 'warn' ? (
                <AlertTriangle size={15} style={{ color: 'var(--warn, #f59e0b)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              ) : (
                <XCircle size={15} style={{ color: 'var(--err, #ef4444)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              )}
              <div style={{ minWidth: 0 }}>
                <strong>{row.title}:</strong> <span className="muted">{row.detail}</span>
              </div>
            </li>
          ))}
          {(checkingAccount || accountHealth) && (
            <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              {checkingAccount ? (
                <RefreshCw size={15} className="spin" style={{ color: 'var(--accent, #60a5fa)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              ) : accountHealth?.ok ? (
                <CheckCircle2 size={15} style={{ color: 'var(--ok, #22c55e)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              ) : accountHealth?.status === 'banned' ? (
                <XCircle size={15} style={{ color: 'var(--err, #ef4444)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              ) : (
                <AlertTriangle size={15} style={{ color: 'var(--warn, #f59e0b)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              )}
              <div style={{ minWidth: 0 }}>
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
        <div className="row-wrap" style={{ marginTop: 10, gap: 8 }}>
          {summary.bestNode?.tag && state?.selectedNodeTag !== summary.bestNode.tag && (
            <button
              type="button"
              className="ds-btn sm"
              disabled={busy || tuningDpi}
              onClick={() => onSelectNode(summary.bestNode!.tag!)}
            >
              <Zap size={13} aria-hidden="true" />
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
  );
}
