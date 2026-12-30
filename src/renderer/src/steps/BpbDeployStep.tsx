import { WizardFigure } from '../components/WizardFigure';
import { X } from 'lucide-react';
import type { BuilderState } from '../../../shared/types';
import { ConsoleDrawer, type LogEntry } from '../ConsoleDrawer';
import type { I18nStrings } from '../lib/i18n';
import { WizardIcon } from './WizardIcons';

export interface BpbDeployStepProps {
  state: BuilderState | null;
  tr: I18nStrings;
  busy: boolean;
  logs: LogEntry[];
  deployError: string | null;
  onDismissError: () => void;
  onBack: () => void;
  onNext: () => void;
  onOpenCloudflareDashboard: () => void;
  onDeployBpb: () => void;
}

export function BpbDeployStep({
  state,
  tr,
  busy,
  logs,
  deployError,
  onDismissError,
  onBack,
  onNext,
  onOpenCloudflareDashboard,
  onDeployBpb,
}: BpbDeployStepProps) {
  return (
    <div className="card wizard-step-card">
      <div className="wizard-intro">
        <div className="eyebrow">{tr.step2Eyebrow}</div>
        <h1>{tr.step2Heading}</h1>
        <p>{tr.step2Subtitle}</p>
        <WizardFigure step={2} />
      </div>
      {state?.projectName && (
        <div className="kv-row">
          {tr.step2ProjectLabel} <span className="mono">{state.projectName}</span>
        </div>
      )}
      {state?.mainDomain && (
        <div className="alert ok">
          {tr.step2PagesDomainPrefix} {state.mainDomain}
        </div>
      )}
      {deployError && (
        <div className="alert err" role="alert" style={{ width: '100%' }}>
          <div className="alert-body">
            <div>{deployError}</div>
            <div className="row-wrap" style={{ marginTop: 6 }}>
              <button type="button" className="sm primary" disabled={busy} onClick={onDeployBpb}>
                {tr.diagFixUnknownBtn}
              </button>
            </div>
          </div>
          <button type="button" className="dismiss-btn" aria-label={tr.close} onClick={onDismissError}>
            <X size={17} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="row-wrap">
        <button disabled={busy} onClick={onBack}>
          {tr.back}
        </button>
        <button data-desktop="" onClick={onOpenCloudflareDashboard}>
          {tr.step2CfDashBtn} <WizardIcon name="external" />
        </button>
        <button
          data-desktop=""
          className={state?.mainDomain ? '' : 'primary'}
          disabled={busy}
          aria-busy={busy}
          onClick={onDeployBpb}
        >
          {busy ? tr.step2Deploying : state?.mainDomain ? tr.step2Reinstall : tr.step2Install}
        </button>
        {state?.mainDomain && (
          <button className="primary" disabled={busy} onClick={onNext}>
            {tr.step2NextGcore} <WizardIcon name="arrow" />
          </button>
        )}
      </div>
      <div style={{ width: '100%' }}>
        <ConsoleDrawer logs={logs} title={tr.installLogTitle} defaultOpen={Boolean(deployError)} />
      </div>
    </div>
  );
}
