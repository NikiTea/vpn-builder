import { useState } from 'react';
import { toast } from 'sonner';
import type { BuilderState } from '../../../shared/types';
import { isVpnReady } from '../lib/validation';
import type { SecuritySettingPatch } from '../settings/types';
import type { VpnCore } from './useVpnCore';

export function useMaintenanceActions(core: VpnCore) {
  const {
    status,
    step,
    tr,
    portablePass,
    actionLockRef,
    setState,
    setBusy,
    setBanner,
    setConfirmRotate,
    setPortablePass,
    setGcoreInput,
    setTgLan,
    setDirectAppsText,
    setUpdateInfo,
    setHiddenUpdate,
    setUpdateMessage,
    clearTestResults,
  } = core;

  const [configPreview, setConfigPreview] = useState<string | null>(null);
  const [loadingConfigPreview, setLoadingConfigPreview] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [upgradingBpb, setUpgradingBpb] = useState(false);

  const handleLoadConfigPreview = async () => {
    if (loadingConfigPreview) return;
    setLoadingConfigPreview(true);
    try {
      const res = await window.vpnApi.getSingboxConfigPreview();
      if (res.ok && res.configJson) setConfigPreview(res.configJson);
      else setBanner({ type: 'err', text: res.error || tr.errConfigPreview });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setLoadingConfigPreview(false);
    }
  };

  const handleSecuritySetting = async (patch: SecuritySettingPatch, quiet = false) => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    try {
      setState(await window.vpnApi.updateSecuritySettings(patch));
      if (status?.myVpnRunning || status?.tgProxyRunning) {
        toast.info(tr.toastSettingsRestart);
        setBanner({ type: 'info', text: tr.bannerSettingsRestart });
      } else if (!quiet) {
        toast.success(tr.toastSettingsSaved);
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleUpdateStateField = (patch: Partial<BuilderState>) => {
    void window.vpnApi
      .updateState(patch)
      .then((next) => {
        setState(next);
        toast.success(tr.toastSettingSaved);
      })
      .catch((error) => {
        setBanner({ type: 'err', text: String(error) });
      });
  };

  const handleRotateKeys = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    try {
      const res = await window.vpnApi.rotateProfileKeys();
      if (!res.ok || !res.state) {
        setBanner({ type: 'err', text: res.error || tr.errRotateKeys });
        return;
      }
      clearTestResults();
      setState(res.state);
      setConfirmRotate(false);
      setBanner({ type: 'warn', text: tr.warnKeysRotated });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleExportPortable = async () => {
    if (actionLockRef.current) return;
    if (portablePass.length < 8) {
      setBanner({ type: 'warn', text: tr.warnPassMin8 });
      return;
    }
    actionLockRef.current = true;
    setBusy(true);
    try {
      const res = await window.vpnApi.exportPortableBackup(portablePass);
      if (res.canceled) return;
      if (res.ok) {
        setPortablePass('');
        toast.success(tr.toastPortableSaved);
        setBanner({ type: 'ok', text: tr.bannerPortableSaved });
      } else {
        setBanner({ type: 'err', text: res.error || tr.errExportPortable });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleImportPortable = async () => {
    if (actionLockRef.current) return;
    if (portablePass.length < 8) {
      setBanner({ type: 'warn', text: tr.warnPassMin8 });
      return;
    }
    actionLockRef.current = true;
    setBusy(true);
    try {
      const res = await window.vpnApi.importPortableBackup(portablePass);
      if (res.canceled) return;
      if (!res.ok || !res.state) {
        setBanner({ type: 'err', text: res.error || tr.errImportPortable });
        return;
      }
      clearTestResults();
      setState(res.state);
      setGcoreInput(res.state.pendingGcoreDomain || res.state.gcoreDomain || '');
      setTgLan(!!res.state.tgProxyLan);
      setDirectAppsText((res.state.directApps || []).join('\n'));
      setPortablePass('');
      setConfirmRotate(false);
      if (step === 1) core.navigate(isVpnReady(res.state) ? 4 : res.state.mainDomain ? 3 : core.oauthLoggedIn ? 2 : 1);
      toast.success(tr.toastPortableImported);
      setBanner({ type: 'ok', text: tr.bannerPortableImported });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleBackup = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    try {
      const r = await window.vpnApi.backupState();
      if (!r.canceled) {
        if (r.ok) toast.success(tr.toastBackupSaved);
        setBanner(
          r.ok
            ? { type: 'ok', text: tr.bannerBackupSaved }
            : { type: 'err', text: r.error || tr.errBackup }
        );
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    try {
      const result = await window.vpnApi.restoreState();
      if (result.canceled) return;
      if (!result.ok || !result.state) {
        setBanner({ type: 'err', text: result.error || tr.errRestore });
        return;
      }
      const restored = result.state;
      clearTestResults();
      setState(restored);
      setGcoreInput(restored.pendingGcoreDomain || restored.gcoreDomain || '');
      setTgLan(!!restored.tgProxyLan);
      setDirectAppsText((restored.directApps || []).join('\n'));
      setConfirmRotate(false);
      toast.success(tr.toastRestored);
      setBanner({ type: 'ok', text: tr.bannerRestored });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (downloadingUpdate) return;
    setUpdateMessage(tr.msgUpdateRequesting);
    setDownloadingUpdate(true);
    try {
      const res = await window.vpnApi.downloadUpdate();
      if (res.ok) {
        setUpdateMessage(tr.msgUpdateDownloaded);
        toast.success(res.sha256Verified ? tr.toastUpdateVerified : tr.toastUpdateDownloaded);
      } else {
        setUpdateMessage(res.error || tr.errDownloadUpdate);
        setBanner({ type: 'err', text: res.error || tr.errDownloadUpdate });
      }
    } catch (error) {
      setUpdateMessage(String(error));
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setDownloadingUpdate(false);
    }
  };

  const handleUpgradeBpb = async () => {
    if (upgradingBpb) return;
    setUpgradingBpb(true);
    try {
      const res = await window.vpnApi.upgradeBpbWorker();
      if (res.ok) toast.success(`${tr.toastBpbUpgraded}${res.version || tr.bpbLatestVersion}`);
      else {
        setBanner({
          type: 'err',
          text: res.rolledBack
            ? `${tr.errBpbRolledBack}${res.error}`
            : res.error || tr.errUpgradeBpb,
        });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setUpgradingBpb(false);
    }
  };

  const handleExportDiagnostics = async () => {
    try {
      const res = await window.vpnApi.exportDiagnostics();
      if (res.ok) toast.success(tr.toastDiagSaved);
      else if (!res.canceled && res.error) setBanner({ type: 'err', text: res.error });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    }
  };

  const handlePickDirectApp = async () => {
    try {
      const res = await window.vpnApi.pickDirectApp();
      if (res.ok && res.name) {
        setDirectAppsText((prev) => {
          const lines = prev.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
          if (!lines.some((l) => l.toLowerCase() === res.name!.toLowerCase())) lines.push(res.name!);
          return lines.join('\n');
        });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    try {
      const info = await window.vpnApi.checkUpdates();
      setUpdateInfo(info);
      setHiddenUpdate('');
      localStorage.removeItem('vpn.hiddenUpdate');
      if (!info.ok) setBanner({ type: 'warn', text: info.error || tr.errCheckUpdates });
      else if (!info.updateAvailable) {
        setBanner({ type: 'ok', text: `${tr.msgUpToDatePrefix}${info.currentVersion}).` });
      }
    } catch (error) {
      setBanner({ type: 'err', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setCheckingUpdate(false);
    }
  };

  return {
    configPreview,
    loadingConfigPreview,
    checkingUpdate,
    downloadingUpdate,
    upgradingBpb,
    handleLoadConfigPreview,
    handleSecuritySetting,
    handleUpdateStateField,
    handleRotateKeys,
    handleExportPortable,
    handleImportPortable,
    handleBackup,
    handleRestore,
    handleDownloadUpdate,
    handleUpgradeBpb,
    handleExportDiagnostics,
    handlePickDirectApp,
    handleCheckUpdates,
  };
}
