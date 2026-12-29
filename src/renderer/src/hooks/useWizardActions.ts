import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { CloudflareAccountInfo } from '../../../shared/types';
import { normalizePublicDomain } from '../lib/validation';
import type { VpnCore } from './useVpnCore';

export function useWizardActions(core: VpnCore) {
  const {
    state,
    status,
    tr,
    browserName,
    busy,
    oauthLoggedIn,
    oauthWaiting,
    cfTokenInput,
    gcoreToken,
    gcoreInput,
    actionLockRef,
    setState,
    setStatus,
    setStep,
    setBusy,
    setOauthLoggedIn,
    setOauthWaiting,
    setBanner,
    setCfTokenInput,
    setGcoreToken,
    setGcoreInput,
    setProxyPending,
    setClearCookiesDialogOpen,
    setDeployError,
    clearTestResults,
  } = core;

  const [cfAccounts, setCfAccounts] = useState<CloudflareAccountInfo[]>([]);
  const [selectedCfAccountId, setSelectedCfAccountId] = useState<string>('');
  const [loadingCfAccounts, setLoadingCfAccounts] = useState(false);

  // Load Cloudflare accounts when logged in via OAuth so multi-account users can pick one
  useEffect(() => {
    if (!oauthLoggedIn || oauthWaiting || !window.vpnApi?.listCfAccounts) {
      setCfAccounts([]);
      return;
    }

    let cancelled = false;
    setLoadingCfAccounts(true);
    void window.vpnApi
      .listCfAccounts()
      .then((res) => {
        if (cancelled) return;
        if (res.ok && Array.isArray(res.accounts)) {
          setCfAccounts(res.accounts);
          setSelectedCfAccountId(res.selectedAccountId || state?.cfAccountId || res.accounts[0]?.id || '');
        }
      })
      .catch(() => {
        // Non-blocking: fall back to default account
      })
      .finally(() => {
        if (!cancelled) setLoadingCfAccounts(false);
      });

    return () => {
      cancelled = true;
    };
  }, [oauthLoggedIn, oauthWaiting, state?.cfAccountId]);

  const handleSelectCfAccount = async (accountId: string) => {
    if (!window.vpnApi?.selectCfAccount || busy) return;
    setBusy(true);
    try {
      const res = await window.vpnApi.selectCfAccount(accountId);
      if (res.ok) {
        setSelectedCfAccountId(res.accountId || accountId);
        setState((prev) => (prev ? { ...prev, cfAccountId: res.accountId || accountId } : prev));
        toast.success(
          res.accountName ? `${tr.cfAccountSelectedToast}: ${res.accountName}` : tr.cfAccountSelectedToast
        );
      } else {
        setBanner({ type: 'err', text: res.error || tr.cfAccountSelectErr });
      }
    } catch (error) {
      setBanner({ type: 'err', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleClearCookies = async () => {
    setBusy(true);
    try {
      const res = await window.vpnApi.clearBrowserCookies();
      if (res.ok) {
        setClearCookiesDialogOpen(false);
        toast.success(tr.toastCookiesCleared);
        setBanner({ type: 'ok', text: tr.toastCookiesCleared });
      } else {
        setClearCookiesDialogOpen(false);
        setBanner({ type: 'warn', text: res.error || tr.errClearCookies });
      }
    } catch (error) {
      setClearCookiesDialogOpen(false);
      setBanner({
        type: 'err',
        text: `${tr.errClearCookies}: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleBootstrap = async () => {
    if (!status) return;
    const wasRunning = status.bootstrapRunning;
    setProxyPending(true);
    try {
      if (wasRunning) {
        const nextStatus = await window.vpnApi.stopBootstrap();
        setStatus(nextStatus);
        if (nextStatus.lastError) setBanner({ type: 'err', text: nextStatus.lastError });
      } else {
        const res = await window.vpnApi.startBootstrap();
        setStatus(res.status);
        if (!res.ok) setBanner({ type: 'err', text: res.error || tr.errProxyEnable });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBanner({
        type: 'err',
        text: wasRunning ? `${tr.errProxyDisable}: ${msg}` : `${tr.errProxyEnable} ${msg}`,
      });
    } finally {
      setProxyPending(false);
    }
  };

  const handleCfLogin = async (useSystemDefault = false) => {
    if (oauthWaiting || busy) return;
    setOauthWaiting(true);
    setBanner({
      type: 'info',
      text: `${tr.msgOauthWaitingPrefix}${useSystemDefault ? tr.msgOauthMainBrowser : browserName}${tr.msgOauthWaitingSuffix}`,
    });
    try {
      const res = await window.vpnApi.cfLogin(useSystemDefault);
      if (res.ok && res.state) {
        setState(res.state);
        setOauthLoggedIn(true);
        setBanner({ type: 'ok', text: `${tr.msgCfConnected}: ${res.accEmail}` });
        let multiAccount = false;
        if (window.vpnApi.listCfAccounts) {
          try {
            const accRes = await window.vpnApi.listCfAccounts();
            if (accRes.ok && Array.isArray(accRes.accounts)) {
              setCfAccounts(accRes.accounts);
              setSelectedCfAccountId(accRes.selectedAccountId || res.state.cfAccountId || accRes.accounts[0]?.id || '');
              multiAccount = accRes.accounts.length > 1;
            }
          } catch {
            // Non-blocking: proceed to Step 2 with default account
          }
        }
        if (!multiAccount) {
          setStep(2);
        }
      } else if (res.error && !res.error.includes('код null') && !res.error.includes('отменён')) {
        setBanner({ type: 'err', text: res.error });
      }
    } catch (error) {
      setBanner({
        type: 'err',
        text: `${tr.errCfLogin}: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      setOauthWaiting(false);
    }
  };

  const handleReopenOAuth = async (useCleanBrowser: boolean) => {
    try {
      const res = await window.vpnApi.cfReopenOAuth(useCleanBrowser);
      if (!res.ok && res.error) setBanner({ type: 'warn', text: res.error });
    } catch (error) {
      setBanner({
        type: 'err',
        text: `${tr.errReopenOauth}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const handleCancelOAuth = async () => {
    try {
      await window.vpnApi.cfCancelLogin();
      setOauthWaiting(false);
      setBanner({ type: 'info', text: tr.msgOauthCanceled });
    } catch (error) {
      setBanner({
        type: 'err',
        text: `${tr.errCancelOauth}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const handleOpenCfTokenPage = async () => {
    try {
      const url = await window.vpnApi.cfTokenUrl();
      const res = await window.vpnApi.openExternal(url);
      if (!res.ok) setBanner({ type: 'err', text: res.error || tr.errOpenTokenPage });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    }
  };

  const handleCfLoginWithToken = async () => {
    if (actionLockRef.current) return;
    const raw = cfTokenInput.trim();
    if (!raw) {
      setBanner({ type: 'warn', text: tr.warnPasteCfToken });
      return;
    }
    actionLockRef.current = true;
    setBusy(true);
    setBanner({ type: 'info', text: tr.msgCheckingCfToken });
    try {
      const res = await window.vpnApi.cfLoginWithToken(raw);
      if (!res.ok || !res.state) {
        setBanner({ type: 'err', text: res.error || tr.errCfTokenLogin });
        return;
      }
      setCfTokenInput('');
      setState(res.state);
      setOauthLoggedIn(true);
      toast.success(`${tr.msgCfConnected} (${res.accEmail || 'API Token'})`);
      setBanner({ type: 'ok', text: `${tr.msgCfTokenConnected}: ${res.accEmail || ''}` });
      let multiAccount = false;
      if (window.vpnApi.listCfAccounts) {
        try {
          const accRes = await window.vpnApi.listCfAccounts();
          if (accRes.ok && Array.isArray(accRes.accounts)) {
            setCfAccounts(accRes.accounts);
            setSelectedCfAccountId(accRes.selectedAccountId || res.state.cfAccountId || accRes.accounts[0]?.id || '');
            multiAccount = accRes.accounts.length > 1;
          }
        } catch {
          // Non-blocking: proceed to Step 2 with default account
        }
      }
      if (!multiAccount) {
        setStep(2);
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const deploy = async (domain?: string) => {
    clearTestResults();
    const res = await window.vpnApi.cfDeployBpb(domain);
    if (res.state) setState(res.state);
    return res;
  };

  const handleDeployBpb = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    setDeployError(null);
    setBanner({ type: 'info', text: tr.msgDeployingBpb });
    try {
      const res = await deploy();
      if (res.cancelled) {
        setBanner(null);
        return;
      }
      if (res.ok) {
        setDeployError(null);
        setBanner({ type: 'ok', text: `${tr.msgBpbDeployed}${res.state?.mainDomain || state?.mainDomain || ''}` });
      } else {
        const msg = res.error || tr.errDeployBpb;
        setDeployError(msg);
        setBanner({ type: 'err', text: msg });
      }
    } catch (error) {
      const msg = `${tr.errDeployBpb}: ${error instanceof Error ? error.message : String(error)}`;
      setDeployError(msg);
      setBanner({
        type: 'err',
        text: msg,
      });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleGcoreAutoSetup = async () => {
    if (actionLockRef.current) return;
    const token = gcoreToken.trim();
    if (!token) {
      setBanner({ type: 'err', text: tr.errPasteGcoreToken });
      return;
    }
    actionLockRef.current = true;
    setBusy(true);
    setBanner({ type: 'info', text: tr.msgGcoreAutoSetting });
    try {
      const setup = await window.vpnApi.gcoreAutoSetup(token);
      if (!setup.ok || !setup.gcoreDomain) {
        setBanner({ type: 'err', text: setup.error || tr.errGcoreAutoApi });
        return;
      }
      setGcoreInput(setup.gcoreDomain);
      setGcoreToken('');
      setBanner({
        type: 'info',
        text: `${tr.msgGcoreUpdatingWorkerPrefix}${setup.gcoreDomain}${tr.msgGcoreUpdatingWorkerSuffix}`,
      });
      const res = await deploy(setup.gcoreDomain);
      if (res.cancelled) {
        setBanner(null);
        return;
      }
      if (res.ok) {
        setBanner({ type: 'ok', text: `${tr.msgGcoreAutoDone}${setup.gcoreDomain}` });
        setStep(4);
      } else {
        setBanner({ type: 'err', text: res.error || tr.errGcoreWorkerFailed });
      }
    } catch (error) {
      setBanner({
        type: 'err',
        text: `${tr.errGcoreAutoSetup}: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleGcoreSaveAndRedeploy = async () => {
    if (actionLockRef.current) return;
    const clean = normalizePublicDomain(gcoreInput);
    if (!clean) {
      setBanner({ type: 'err', text: tr.errGcoreDomainInvalid });
      return;
    }
    actionLockRef.current = true;
    setGcoreInput(clean);
    setBusy(true);
    setBanner({ type: 'info', text: tr.msgGcoreSaving });
    try {
      const res = await deploy(clean);
      if (res.cancelled) {
        setBanner(null);
        return;
      }
      if (res.ok) {
        setBanner({ type: 'ok', text: `${tr.msgGcoreSaved}${clean}` });
        setStep(4);
      } else {
        setBanner({ type: 'err', text: res.error || tr.errRedeploy });
      }
    } catch (error) {
      setBanner({
        type: 'err',
        text: `${tr.errGcoreSaveRedeploy}: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  return {
    cfAccounts,
    selectedCfAccountId,
    loadingCfAccounts,
    handleSelectCfAccount,
    handleClearCookies,
    handleToggleBootstrap,
    handleCfLogin,
    handleReopenOAuth,
    handleCancelOAuth,
    handleOpenCfTokenPage,
    handleCfLoginWithToken,
    deploy,
    handleDeployBpb,
    handleGcoreAutoSetup,
    handleGcoreSaveAndRedeploy,
  };
}
