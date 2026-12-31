import { Starfield, StarfieldProvider } from './components/Starfield';
import { Titlebar } from './components/Titlebar';
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
import { X } from 'lucide-react';
import { Toaster } from 'sonner';
import { BUILD_ID } from '../../shared/buildId';
import type { WizardStep } from '../../shared/types';
import { WizardFigure } from './components/WizardFigure';
import GradientWaves from './components/GradientWaves';
import { ProfileAutoDiagCard } from './components/ProfileAutoDiagCard';
import { useDashboardActions } from './hooks/useDashboardActions';
import { COMBINED_TARGET_ID, useVpnCore } from './hooks/useVpnCore';
import { useWizardActions } from './hooks/useWizardActions';
import { explainError, stripAnsi } from './lib/errorHints';
import { I18nContext } from './lib/i18nContext';
import { MOTION_ENTER, MOTION_SPRING_NAV, MOTION_TAB } from './lib/motionTokens';
import { GuestAccess } from './myvpn/GuestAccess';
import { VpnConnection, VpnSubscription } from './MyVpn';
import { ClearCookiesDialog, ModeChoiceDialog, ProxyDialog, UpdateBanner } from './steps/AppDialogs';
import { CloudflareReconnectDialog } from './steps/CloudflareReconnectDialog';
import { DashboardNav } from './steps/DashboardHeader';
import { HomeGuideRow, type HomeGuideItem } from './steps/HomeGuideRow';
import { TelegramProxyCard } from './steps/TelegramProxyCard';
import { WizardIcon } from './steps/WizardIcons';

const AllVpnTab = lazy(() => import('./AllVpnTab').then((m) => ({ default: m.AllVpnTab })));
const VpnSettings = lazy(() => import('./VpnSettings').then((m) => ({ default: m.VpnSettings })));
const CloudflareStep = lazy(() => import('./steps/CloudflareStep').then((m) => ({ default: m.CloudflareStep })));
const BpbDeployStep = lazy(() => import('./steps/BpbDeployStep').then((m) => ({ default: m.BpbDeployStep })));
const GcoreStep = lazy(() => import('./steps/GcoreStep').then((m) => ({ default: m.GcoreStep })));

export default function App() {
  const core = useVpnCore();
  const wizard = useWizardActions(core);
  const dash = useDashboardActions(core, wizard.deploy);
  const { locale, tr } = core;

  const prevStepRef = useRef(core.step);
  const initializedRef = useRef(false);
  const [autoDiagToken, setAutoDiagToken] = useState(0);
  const [manualDiagToken, setManualDiagToken] = useState(0);
  useEffect(() => {
    if (!core.state) return;
    if (!initializedRef.current) {
      initializedRef.current = true;
      prevStepRef.current = core.step;
      return;
    }
    if (prevStepRef.current < 4 && core.step === 4 && core.vpnReady) {
      setAutoDiagToken((n) => n + 1);
    }
    prevStepRef.current = core.step;
  }, [core.state, core.step, core.vpnReady]);

  const stepLabels: Array<{ id: WizardStep; title: string }> = [
    { id: 1, title: tr.step1Title },
    { id: 2, title: tr.step2Title },
    { id: 3, title: tr.step3Title },
    { id: 4, title: tr.step4Title },
  ];

  const isCombinedSelected = core.selectedTarget === COMBINED_TARGET_ID;
  const readyProfilesCount = useMemo(
    () => dash.detailedProfiles.filter((p) => p.ready).length,
    [dash.detailedProfiles]
  );
  const hasReadyProfile = core.vpnReady || core.profiles.some((p) => p.ready);

  const profileSelectorOptions = useMemo(() => {
    const base =
      core.profiles.length > 0
        ? core.profiles.map((p) => ({
            value: p.id,
            label: p.id === core.activeProfileId ? core.activeProfileLabel || p.label : p.label,
          }))
        : [{ value: core.activeProfileId, label: core.activeProfileLabel || 'VPN 1' }];
    return [
      ...base,
      {
        value: COMBINED_TARGET_ID,
        label: readyProfilesCount > 0 ? `${tr.combinedVpnOption} (${readyProfilesCount})` : tr.combinedVpnOption,
      },
    ];
  }, [core.profiles, core.activeProfileId, core.activeProfileLabel, readyProfilesCount, tr.combinedVpnOption]);

  const handleSelectTarget = (value: string) => {
    if (value === COMBINED_TARGET_ID) {
      core.setSelectedTarget(COMBINED_TARGET_ID);
      void dash.refreshDetailedProfiles();
      return;
    }
    core.setSelectedTarget(value);
    if (value !== core.activeProfileId) {
      void core.changeProfile(value);
    }
  };

  const returnToMyVpn = () => {
    const previous = core.profiles.find(p => p.ready && p.id === sessionStorage.getItem('vpn.previousProfile'));
    const target = previous ?? core.profiles.find(p => p.ready);
    if (!core.vpnReady && target) void core.changeProfile(target.id);
    else core.navigate(4);
  };

  const handleEditProfile = (id: string, isActive: boolean) => {
    if (isActive) {
      core.navigate(core.state?.mainDomain ? 3 : core.oauthLoggedIn ? 2 : 1);
      return;
    }
    sessionStorage.setItem('vpn.openWizardAfterSwitch', '1');
    void core.changeProfile(id);
  };

  const handleOpenProfileFromList = (id: string) => {
    core.setSelectedTarget(id);
    core.setFinalTab('main');
    if (id !== core.activeProfileId) {
      void core.changeProfile(id);
    }
  };

  const isRunningAny = Boolean(
    core.status?.myVpnRunning ||
      core.status?.systemProxyEnabled ||
      core.status?.proxyProtectionActive ||
      core.status?.reconnecting
  );

  // Dynamic mini-guide items (only active/relevant items; completed ones disappear)
  const getGuideItems = (): HomeGuideItem[] => {
    const items: HomeGuideItem[] = [];
    if (core.updateInfo?.updateAvailable && core.hiddenUpdate !== core.updateInfo.latestVersion) {
      items.push({
        id: 'update',
        label: `${tr.guideItemUpdate} · v${core.updateInfo.latestVersion}`,
        actionLabel: tr.guideOpenAction,
        onAction: () => core.openSettings('updates'),
      });
    }
    if (!core.vpnReady) {
      items.push({
        id: 'incomplete',
        label: tr.guideItemIncomplete,
        actionLabel: tr.guideOpenAction,
        onAction: () => core.navigate(core.state?.mainDomain ? 3 : core.oauthLoggedIn ? 2 : 1),
      });
    }
    if (core.noNodes) {
      items.push({
        id: 'nodes',
        label: tr.guideItemNoNodes,
        actionLabel: tr.guideOpenAction,
        onAction: () => core.openSettings('connection'),
      });
    }
    if (
      core.status?.rules &&
      (core.status.rules.ads === 'unavailable' || core.status.rules.geoIp === 'unavailable')
    ) {
      items.push({
        id: 'rules',
        label: tr.guideItemRules,
        actionLabel: tr.guideRetryAction,
        onAction: () => void dash.retryRules(),
      });
    }
    return items;
  };
  const guideItems = core.finalTab === 'main' ? getGuideItems() : [];

  return (
    <I18nContext.Provider value={{ locale, tr }}>
      <MotionConfig reducedMotion="user">
        <StarfieldProvider animated={core.state?.backgroundWaves === 'on' || (core.state?.backgroundWaves !== 'off' && navigator.hardwareConcurrency >= 4)}>
        <div
          className="app-shell"
          onClickCapture={(event) => {
            const button = (event.target as Element).closest('button');
            if (!window.vpnApi && button?.closest('[data-desktop]')) {
              event.stopPropagation();
              core.desktopOnly();
            }
          }}
        >
          <Starfield />
          <Titlebar
            home={core.step === 4 && core.finalTab === 'main'}
            busy={core.busy}
            onSettings={core.step === 4 && core.finalTab !== 'settings' ? () => core.openSettings('connection') : undefined}
          />
          <div className="window-content" key={core.step === 4 ? core.finalTab : core.step}>
          {core.showWaves && core.step !== 4 && (
            <div className="app-bg-waves" aria-hidden="true">
              <GradientWaves
                horizonColor="#3b82f6"
                waveColor="#7dd3fc"
                crestColor="#f0f9ff"
                backgroundColor={core.resolvedTheme === 'light' ? '#f1f5f9' : '#09090b'}
                lightMode={core.resolvedTheme === 'light'}
                speed={0.38}
                amplitude={2.4}
                relief={1}
                lightAngle={120}
                sheen={0.38}
                opacity={0.86}
                brightness={1.25}
                quality="medium"
                mouseInteraction
                parallaxStrength={0.12}
                mouseStrength={0.25}
                swellOnClick={false}
              />
            </div>
          )}

          <CloudflareReconnectDialog isolated={core.activeProfileId !== 'default'} />
          <ProxyDialog
            dialogRef={core.proxyDialog}
            tr={tr}
            browserName={core.browserName}
            status={core.status}
            busy={core.busy}
            proxyPending={core.proxyPending}
            onToggleBootstrap={() => void wizard.handleToggleBootstrap()}
            onClearCookies={() => core.setClearCookiesDialogOpen(true)}
          />

          <ClearCookiesDialog
            open={core.clearCookiesDialogOpen}
            busy={core.busy}
            tr={tr}
            onCancel={() => core.setClearCookiesDialogOpen(false)}
            onConfirm={() => void wizard.handleClearCookies()}
          />

          <ModeChoiceDialog
            open={core.modeDialog.open}
            initialMode={core.state?.connectionMode || 'proxy'}
            currentMode={core.state?.connectionMode || 'proxy'}
            running={isRunningAny}
            autoStart={core.modeDialog.autoStart}
            busy={core.busy}
            tunError={core.modeDialog.tunError}
            tr={tr}
            onCancel={() => core.setModeDialog({ open: false, autoStart: false, targetCombined: false, tunError: null })}
            onConfirm={(mode) => void dash.handleConfirmModeChoice(mode)}
            onChooseProxyFallback={() => void dash.handleFallbackToProxy()}
          />

          <Suspense fallback={null}>
        <main className={core.step === 4 ? (core.finalTab === 'settings' ? 'wide vpn-dashboard' : 'home-main vpn-dashboard') : ''}>
            {core.initializing ? (
              <div className="card vpn-loading" role="status">
                <WizardFigure />
                <h1>{tr.loadingSettings}</h1>
              </div>
            ) : (
              <>
                {(core.step !== 4 || !core.vpnReady) && (
                  <nav className="stepper" aria-label={tr.stepperAria}>
                    {stepLabels.map((item) => (
                      <Fragment key={item.id}>
                        {item.id > 1 && (
                          <span className={`line ${item.id <= core.step && core.completed[item.id - 1] ? 'done' : ''}`} />
                        )}
                        <button
                          className={`step ${item.id === core.step ? 'active' : core.completed[item.id] ? 'done' : ''}`}
                          aria-current={core.step === item.id ? 'step' : undefined}
                          disabled={core.pending}
                          onClick={() => item.id === 4 ? returnToMyVpn() : core.navigate(item.id)}
                        >
                          {item.id === core.step && (
                            <motion.i
                              layoutId="wizard-step-active"
                              className="step-active-bg"
                              transition={MOTION_SPRING_NAV}
                              aria-hidden="true"
                            />
                          )}
                          <span>
                            {item.id !== core.step && core.completed[item.id] ? (
                              <WizardIcon name="check" />
                            ) : (
                              item.id
                            )}
                          </span>
                          {item.title}
                        </button>
                      </Fragment>
                    ))}
                  </nav>
                )}

                {core.updateInfo?.updateAvailable &&
                  core.updateInfo.severity === 'critical' &&
                  core.noticeVersion === core.updateInfo.latestVersion && (
                    <UpdateBanner
                      tr={tr}
                      updateInfo={core.updateInfo}
                      updateMessage={core.updateMessage}
                      downloadingUpdate={dash.downloadingUpdate}
                      onHideUpdate={core.hideUpdate}
                      onDownloadUpdate={() => void dash.handleDownloadUpdate()}
                      onOpenRelease={(url) => core.openExternalSafe(url, tr.errOpenRelease)}
                    />
                  )}

                {core.banner && !(core.step === 2 && core.deployError === core.banner.text) && (() => {
                  const cleanBanner = stripAnsi(core.banner.text);
                  const hint =
                    core.banner.type === 'err' || core.banner.type === 'warn' ? explainError(cleanBanner) : null;
                  return (
                    <motion.div
                      key={`${core.banner.type}-${core.banner.text}`}
                      role={core.banner.type === 'err' ? 'alert' : 'status'}
                      className={`alert ${core.banner.type}`}
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={MOTION_ENTER}
                    >
                      {core.pending && <span className="spinner" />}
                      <div className="alert-body">
                        <div>{cleanBanner}</div>
                        {hint && <div className="alert-hint">{hint}</div>}
                      </div>
                      <button type="button" className="dismiss-btn" aria-label={tr.close} onClick={() => core.setBanner(null)}>
                        <X size={17} aria-hidden="true" />
                      </button>
                    </motion.div>
                  );
                })()}

                <motion.section
                  key={`${core.step}-${core.step === 4 ? core.finalTab : 'wizard'}`}
                  className="stage"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={MOTION_TAB}
                >
                  {core.step === 1 && (
                    <>
                      <details className="card" data-desktop="">
                        <summary>{tr.restorePortable}</summary>
                        <label>
                          {tr.backupPortablePassAria}
                          <input
                            type="password"
                            autoComplete="off"
                            value={core.portablePass}
                            onChange={(event) => core.setPortablePass(event.target.value)}
                          />
                        </label>
                        <button
                          disabled={core.busy || core.portablePass.length < 8}
                          onClick={() => void dash.handleImportPortable()}
                        >
                          {tr.backupImportBtn}
                        </button>
                      </details>
                      <CloudflareStep
                        state={core.state}
                        status={core.status}
                        tr={tr}
                        activeProfileId={core.activeProfileId}
                        browserName={core.browserName}
                        oauthLoggedIn={core.oauthLoggedIn}
                        oauthWaiting={core.oauthWaiting}
                        busy={core.busy}
                        pending={core.pending}
                        cfTokenInput={core.cfTokenInput}
                        cfAccounts={wizard.cfAccounts}
                        selectedCfAccountId={wizard.selectedCfAccountId}
                        loadingCfAccounts={wizard.loadingCfAccounts}
                        hasReadyProfile={hasReadyProfile}
                        onReturnToMyVpn={returnToMyVpn}
                        onSelectCfAccount={(id) => void wizard.handleSelectCfAccount(id)}
                        onSetCfTokenInput={core.setCfTokenInput}
                        onOpenProxyDialog={() => core.proxyDialog.current?.showModal()}
                        onRequestClearCookies={() => core.setClearCookiesDialogOpen(true)}
                        onNavigateNext={() => core.navigate(2)}
                        onCfLogin={(sys) => void wizard.handleCfLogin(sys)}
                        onReopenOAuth={(clean) => void wizard.handleReopenOAuth(clean)}
                        onCancelOAuth={() => void wizard.handleCancelOAuth()}
                        onOpenCfSignUp={() =>
                          core.openExternalSafe('https://dash.cloudflare.com/sign-up', tr.errOpenSignUp)
                        }
                        onOpenCfTokenPage={() => void wizard.handleOpenCfTokenPage()}
                        onCfLoginWithToken={() => void wizard.handleCfLoginWithToken()}
                        onOpenPage={(url, useProxy) => void core.openPage(url, useProxy)}
                      />
                    </>
                  )}

                  {core.step === 2 && (
                    <BpbDeployStep
                      state={core.state}
                      tr={tr}
                      busy={core.busy}
                      logs={core.logs}
                      deployError={core.deployError}
                      onDismissError={() => { core.setDeployError(null); core.setBanner(null); }}
                      onBack={() => core.navigate(1)}
                      onNext={() => core.navigate(3)}
                      onOpenCloudflareDashboard={() => void core.openPage('https://dash.cloudflare.com/', false)}
                      onDeployBpb={() => void wizard.handleDeployBpb()}
                    />
                  )}

                  {core.step === 3 && (
                    <GcoreStep
                      state={core.state}
                      status={core.status}
                      tr={tr}
                      busy={core.busy}
                      copiedKey={core.copiedKey}
                      gcoreToken={core.gcoreToken}
                      gcoreInput={core.gcoreInput}
                      onSetGcoreToken={core.setGcoreToken}
                      onSetGcoreInput={core.setGcoreInput}
                      onOpenProxyDialog={() => core.proxyDialog.current?.showModal()}
                      onRequestClearCookies={() => core.setClearCookiesDialogOpen(true)}
                      onOpenPage={(url, useProxy) => void core.openPage(url, useProxy)}
                      onCopy={(key, val) => void core.copy(key, val)}
                      onAutoSetup={() => void wizard.handleGcoreAutoSetup()}
                      onSaveAndRedeploy={() => void wizard.handleGcoreSaveAndRedeploy()}
                      onBack={() => core.navigate(2)}
                    />
                  )}

                  {core.step === 4 && (
                    <div className="dashboard-single" data-desktop="">
                      {core.finalTab === 'main' ? (
                        <>
                          <VpnConnection
                            ready={core.vpnReady}
                            noNodes={core.noNodes}
                            status={core.status}
                            busy={core.busy}
                            toggling={core.busy && (core.action === 'vpn' || core.action === 'vpn-stop')}
                            stopping={core.action === 'vpn-stop'}
                            connectionMode={core.state?.connectionMode || 'proxy'}
                            elevated={core.isElevated}
                            nodes={core.state?.nodes || []}
                            selectedNodeTag={core.state?.selectedNodeTag || 'auto'}
                            onSelectNode={(tag) => void dash.handleSelectNode(tag)}
                            publicIp={dash.publicIp}
                            checkingPublicIp={dash.checkingPublicIp}
                            onCheckPublicIp={() => void dash.handleCheckPublicIp()}
                            profileOptions={profileSelectorOptions}
                            selectedTarget={core.selectedTarget}
                            isCombined={isCombinedSelected}
                            readyProfilesCount={readyProfilesCount}
                            onSelectTarget={handleSelectTarget}
                            onChangeMode={(mode) => void dash.handleSecuritySetting({ connectionMode: mode, connectionModeConfirmed: true }, true)}
                            tunPermissionDenied={dash.tunPermissionDenied}
                            onFallbackToProxy={() => void dash.handleFallbackToProxy()}
                            tunnelCheck={dash.tunnelCheck}
                            checkingTunnel={dash.checkingTunnel}
                            directChecks={core.directChecks}
                            checkingDiagnostics={core.busy && core.action === 'diagnose'}
                            onRunDiagnostics={() => void dash.runTunnelCheck()}
                            onOpenCountrySettings={() => core.openSettings('connection')}
                            onSwitchToAutoNode={() => void dash.handleSelectNode('auto')}
                            onOpenProfileSetup={() => core.openSettings('access')}
                            onRetryRules={() => void dash.retryRules()}
                            onExportDiagnostics={() => void dash.handleExportDiagnostics()}
                            onOpenAdvancedDiagnostics={() => core.openSettings('diagnostics')}
                            onQuickDiagnostics={!isCombinedSelected ? () => setManualDiagToken((n) => n + 1) : undefined}
                            onToggle={() => void dash.handlePowerClick()}
                            logs={core.logs}
                            connectionProblem={dash.connectionProblem}
                            fixingProblem={dash.fixingProblem}
                            onAutoFixProblem={(problem) => void dash.handleAutoFixProblem(problem)}
                            onDismissProblem={dash.dismissConnectionProblem}
                            onProblemAction={(act) => {
                              if (act === 'countries') core.openSettings('connection');
                              else if (act === 'auto-node') void dash.handleSelectNode('auto');
                              else if (act === 'security') core.openSettings('security');
                              else if (act === 'proxy-mode') void dash.handleFallbackToProxy();
                              else if (act === 'profile-setup') core.openSettings('access');
                              else if (act === 'retry-rules') void dash.retryRules();
                              else if (act === 'retry-check') void dash.runTunnelCheck();
                            }}
                          />

                          {!isCombinedSelected && (
                            <ProfileAutoDiagCard
                              profileId={core.activeProfileId}
                              state={core.state}
                              ready={core.vpnReady}
                              busy={core.busy}
                              vpnRunning={Boolean(core.status?.myVpnRunning)}
                              autoRunToken={autoDiagToken}
                              manualRunToken={manualDiagToken}
                              onSelectNode={(tag) => void dash.handleSelectNode(tag)}
                            />
                          )}
                        </>
                      ) : core.finalTab === 'devices' ? (
                        <>
                          <header className="home-header">
                            <h1>{tr.navDevices}</h1>
                            <span className="muted">{isCombinedSelected ? tr.combinedVpnOption : core.activeProfileLabel}</span>
                          </header>
                          <VpnSubscription
                            onReissue={() => void dash.handleReissueLink()}
                            reissuing={dash.reissuing}
                            key={core.activeProfileId + (isCombinedSelected ? dash.combinedPublishedUrl : core.subUrl)}
                            url={core.subUrl}
                            qr={core.subscriptionQr?.url === core.subUrl ? core.subscriptionQr.data : null}
                            busy={core.busy}
                            copied={isCombinedSelected ? core.copiedKey === 'combined-url' : core.copiedKey === 'sub'}
                            onCopy={() => {
                              const title = (core.state?.subscriptionTitle || core.state?.projectName || '').trim();
                              const copyUrl = title && core.subUrl && !core.subUrl.includes('#')
                                ? `${core.subUrl}#${encodeURIComponent(title)}`
                                : core.subUrl;
                              void core.copy('sub', copyUrl);
                            }}
                            subscriptionTitle={core.state?.subscriptionTitle || core.state?.projectName || ''}
                            onSaveSubscriptionTitle={async (title) => {
                              const updated = await window.vpnApi.updateState({ subscriptionTitle: title });
                              core.setState(updated);
                            }}
                            isCombined={isCombinedSelected}
                            readyProfilesCount={readyProfilesCount}
                            combinedPublishedUrl={dash.combinedPublishedUrl}
                            combinedQrDataUrl={dash.combinedQrDataUrl}
                            publishingCombined={dash.publishingCombined}
                            combinedPublishError={dash.combinedPublishError}
                            copiedList={core.copiedKey === 'combined-sub'}
                            onPublishCombined={() => void dash.handlePublishCombinedLink()}
                            onCopyCombinedList={() => void dash.handleCopyCombinedSub()}
                            onCopyCombinedPublished={() =>
                              void core.copy('combined-url', dash.combinedPublishedUrl)
                            }
                          />

                          {!isCombinedSelected && core.vpnReady && core.state?.gcoreDomain && (
                            <GuestAccess key={core.activeProfileId} profileId={core.activeProfileId}
                              host={core.state.gcoreDomain} enabled={core.state.guestWorkerVersion === '2'}
                              busy={core.busy} setBusy={core.setBusy} enable={() => void wizard.handleDeployBpb()}
                              copy={core.copy} copiedKey={core.copiedKey} />
                          )}

                          <TelegramProxyCard
                            tr={tr}
                            state={core.state}
                            status={core.status}
                            vpnReady={core.vpnReady}
                            noNodes={core.noNodes}
                            busy={core.busy}
                            action={core.action}
                            tgDetailsOpen={core.tgDetailsOpen}
                            tgLan={core.tgLan}
                            tgHost={core.tgHost}
                            tgPort={core.tgPort}
                            tgSocksLink={core.tgSocksLink}
                            tgQrDataUrl={core.tgQrDataUrl}
                            copiedKey={core.copiedKey}
                            onSetTgDetailsOpen={core.setTgDetailsOpen}
                            onSetTgLan={core.setTgLan}
                            onToggleTgProxy={() => void dash.handleToggleTgProxy()}
                            onOpenTgExternal={() => void dash.handleOpenTgExternal()}
                            onCopy={(key, val) => void core.copy(key, val)}
                          />
                          {!core.guideDismissed && guideItems.length > 0 && (
                            <HomeGuideRow
                              title={tr.guideTitle}
                              viewLabel={tr.guideViewBtn}
                              hideLabel={tr.guideHideBtn}
                              items={guideItems}
                              onHide={() => core.setGuideDismissed(true)}
                            />
                          )}
                        </>
                      ) : core.finalTab === 'all' ? (
                        <AllVpnTab
                          profiles={dash.detailedProfiles}
                          loading={dash.loadingDetailedProfiles}
                          busy={core.busy}
                          onBack={() => core.setFinalTab('main')}
                          onSelectProfile={handleOpenProfileFromList}
                          onEditProfile={handleEditProfile}
                          onAddProfile={() => void core.changeProfile()}
                          onDeleteProfile={dash.handleDeleteProfile}
                          activeProject={core.state?.projectName}
                          activeProfileId={core.activeProfileId}
                          setBusy={core.setBusy}
                        />
                      ) : (
                        <div style={{ width: '100%' }}>
                          <p className="muted" style={{ marginBottom: 10 }}>
                            VPN Builder · {BUILD_ID}
                          </p>
                          <VpnSettings
                            initialSection={core.siteToEdit ? 'routing' : core.settingsSection}
                            onSectionChange={core.setSettingsSection}
                            onBackToHome={() => {
                              core.setSiteToEdit('');
                              core.setFinalTab('main');
                            }}
                            onEditProfileSetup={() =>
                              core.navigate(core.state?.mainDomain ? 3 : core.oauthLoggedIn ? 2 : 1)
                            }
                            onOpenTips={() => {
                              core.setGuideDismissed(false);
                              core.setFinalTab('main');
                            }}
                            siteToEdit={core.siteToEdit}
                            onEditRuleFromConnections={(host) => {
                              core.setSiteToEdit(host);
                              core.setSettingsSection('routing');
                            }}
                            state={core.state}
                            status={core.status}
                            panelUrl={core.panelUrl}
                            oauthLoggedIn={core.oauthLoggedIn}
                            vpnReady={core.vpnReady}
                            busy={core.busy}
                            action={core.action}
                            stateLocked={core.stateLocked}
                            noNodes={core.noNodes}
                            nodeTests={core.nodeTests}
                            copiedKey={core.copiedKey}
                            newIp={dash.newIp}
                            ipError={dash.ipError}
                            newIpName={dash.newIpName}
                            confirmRotate={core.confirmRotate}
                            portablePass={core.portablePass}
                            updateInfo={
                              core.hiddenUpdate && core.hiddenUpdate === core.updateInfo?.latestVersion
                                ? null
                                : core.updateInfo
                            }
                            updateMessage={core.updateMessage}
                            onHideUpdate={core.hideUpdate}
                            checkingUpdate={dash.checkingUpdate}
                            directAppsText={core.directAppsText}
                            chainProxyDraft={core.chainProxyDraft}
                            configPreview={dash.configPreview}
                            loadingConfigPreview={dash.loadingConfigPreview}
                            downloadingUpdate={dash.downloadingUpdate}
                            upgradingBpb={dash.upgradingBpb}
                            elevated={core.isElevated}
                            publicIp={dash.publicIp}
                            checkingPublicIp={dash.checkingPublicIp}
                            onCheckPublicIp={() => void dash.handleCheckPublicIp()}
                            onSelectNode={(tag) => void dash.handleSelectNode(tag)}
                            logs={core.logs}
                            directChecks={core.directChecks}
                            proxyCheck={core.proxyCheck}
                            onRunDiagnostics={(includeProxy) => void dash.handleRunDiagnostics(includeProxy)}
                            onRetryRules={() => void dash.retryRules()}
                            leakReport={dash.leakReport}
                            checkingLeak={dash.checkingLeak}
                            onRunLeakTest={() => void dash.handleRunLeakTest()}
                            speedRunning={dash.speedRunning}
                            speedSizeMb={dash.speedSizeMb}
                            speedDirection={dash.speedDirection}
                            speedResult={dash.speedResult}
                            onSpeedSizeChange={dash.setSpeedSizeMb}
                            onSpeedDirectionChange={dash.setSpeedDirection}
                            onRunSpeedTest={() => void dash.handleRunSpeedTest()}
                            onCancelSpeedTest={() => void dash.handleCancelSpeedTest()}
                            tgHost={core.tgHost}
                            tgPort={core.tgPort}
                            onToggleTgProxy={() => void dash.handleToggleTgProxy()}
                            onPublishSubscription={dash.handlePublishSubscription}
                            onOpenPanel={() => {
                              if (core.panelUrl) core.openExternalSafe(core.panelUrl, tr.errOpenPage);
                            }}
                            onCopy={(key, val) => void core.copy(key, val)}
                            onUpdateStateField={dash.handleUpdateStateField}
                            onSecuritySetting={(patch) => void dash.handleSecuritySetting(patch)}
                            onSetChainProxyDraft={core.setChainProxyDraft}
                            onLoadConfigPreview={() => void dash.handleLoadConfigPreview()}
                            onSetConfirmRotate={core.setConfirmRotate}
                            onRotateKeys={() => void dash.handleRotateKeys()}
                            onSetPortablePass={core.setPortablePass}
                            onExportPortable={() => void dash.handleExportPortable()}
                            onImportPortable={() => void dash.handleImportPortable()}
                            onBackup={() => void dash.handleBackup()}
                            onRestore={() => void dash.handleRestore()}
                            onCheckUpdates={() => void dash.handleCheckUpdates()}
                            onDownloadUpdate={() => void dash.handleDownloadUpdate()}
                            onUpgradeBpb={() => void dash.handleUpgradeBpb()}
                            onExportDiagnostics={() => void dash.handleExportDiagnostics()}
                            onPickDirectApp={() => void dash.handlePickDirectApp()}
                            onRelaunchElevated={() => void dash.handleRelaunchElevated()}
                            onSetDirectAppsText={core.setDirectAppsText}
                            onRunNodePing={() => void dash.handleRunDiagnostics(false)}
                            onRedeployWithIps={() => void dash.handleRedeployWithIps()}
                            onLoadAllCountries={() => void dash.handleLoadAllCountries()}
                            onSetNewIp={(val) => {
                              dash.setNewIp(val);
                              dash.setIpError(false);
                            }}
                            onSetNewIpName={dash.setNewIpName}
                            onAddIp={() => void dash.handleAddIp()}
                            onRemoveIp={(index) => void dash.handleRemoveIp(index)}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </motion.section>
              </>
            )}
          </main>
        </Suspense>
          </div>
          {core.step === 4 && (
            <DashboardNav tab={core.finalTab} busy={core.busy || dash.publishingCombined}
              onSelect={core.setFinalTab} />
          )}
          {core.updateInfo?.updateAvailable &&
            core.updateInfo.latestVersion &&
            core.hiddenUpdate !== core.updateInfo.latestVersion && (
              <div
                role="status"
                aria-live="polite"
                style={{
                  position: 'fixed',
                  left: 16,
                  bottom: core.step === 4 ? 76 : 16,
                  zIndex: 45,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 8px 6px 10px',
                  borderRadius: 999,
                  background: 'var(--surface-elevated)',
                  border: '1px solid var(--stroke)',
                  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
                  color: 'var(--text)',
                  fontSize: 12,
                  lineHeight: 1,
                }}
              >
                <button
                  type="button"
                  onClick={() => core.openSettings('updates')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 7,
                    padding: '2px 4px',
                    border: 'none',
                    background: 'transparent',
                    color: 'inherit',
                    font: 'inherit',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: 'var(--accent, #2dd4bf)',
                      flexShrink: 0,
                    }}
                  />
                  <span>
                    {locale === 'en'
                      ? `New version ${core.updateInfo.latestVersion}`
                      : `Новая версия ${core.updateInfo.latestVersion}`}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={locale === 'en' ? 'Hide' : 'Скрыть'}
                  title={locale === 'en' ? 'Hide' : 'Скрыть'}
                  onClick={core.hideUpdate}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 20,
                    height: 20,
                    borderRadius: '50%',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--muted, #94a3b8)',
                    cursor: 'pointer',
                    fontSize: 14,
                    lineHeight: 1,
                    padding: 0,
                    flexShrink: 0,
                  }}
                >
                  ×
                </button>
              </div>
            )}
          <Toaster
            theme={core.resolvedTheme}
            position="bottom-right"
            toastOptions={{
              style: {
                background: 'var(--surface-elevated)',
                border: '1px solid var(--stroke)',
                color: 'var(--text)',
                borderRadius: '8px',
              },
            }}
          />
        </div>
        </StarfieldProvider>
      </MotionConfig>
    </I18nContext.Provider>
  );
}
