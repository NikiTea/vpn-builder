import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { IpcEvents } from '../../../shared/ipc';
import { useI18n } from '../lib/i18nContext';

export function CloudflareReconnectDialog({ isolated }: { isolated: boolean }) {
  const { tr } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [stage, setStage] = useState<IpcEvents['cf:reconnectState']>('closed');
  const waiting = stage === 'waiting';

  useEffect(() => window.vpnApi?.onCfReconnect?.(setStage), []);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (stage === 'closed') node.close();
    else {
      if (!node.open) node.showModal();
      primary.current?.focus();
    }
  }, [stage]);

  const respond = async (accept: boolean) => {
    try {
      const handled = await window.vpnApi.cfReconnect(accept);
      if (!handled && !accept) setStage('closed');
    } catch {
      setStage('closed');
    }
  };

  return (
    <dialog ref={dialog} className="confirm-modal cf-reconnect" aria-labelledby="cf-reconnect-heading"
      aria-describedby="cf-reconnect-message" onCancel={event => {
        event.preventDefault();
        void respond(false);
      }}>
      <div className="card modal-card">
        <div className="row">
          <h2 id="cf-reconnect-heading">{waiting ? tr.cfWaitingTitle : tr.cfExpired}</h2>
          <button type="button" className="dismiss-btn" aria-label={tr.close} onClick={() => void respond(false)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p id="cf-reconnect-message" role="status">
          {stage === 'wrongAccount' ? tr.cfWrongAccount : stage === 'failed' ? tr.cfResumeFailed :
            waiting ? tr.cfResumeWaiting : tr.cfResume}
        </p>
        <div className="row-wrap modal-actions">
          <button type="button" ref={primary} className="primary"
            onClick={() => waiting ? void window.vpnApi.cfReopenOAuth(isolated) : void respond(true)}>
            {waiting ? tr.cfReopenBtn : tr.cfReconnectBtn}
          </button>
        </div>
      </div>
    </dialog>
  );
}
