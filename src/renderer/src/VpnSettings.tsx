import type React from 'react';
import { useEffect, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  HardDriveDownload,
  KeyRound,
  Route,
  Server,
  Shield,
  SlidersHorizontal,
  Stethoscope,
} from 'lucide-react';
import { DsSelect } from './components/DsSelect';
import { I18N, resolveLocale } from './lib/i18n';
import { MOTION_TAB } from './lib/motionTokens';
import { AccessTab } from './settings/AccessTab';
import { AppTab } from './settings/AppTab';
import { BackupTab } from './settings/BackupTab';
import { DiagnosticsTab } from './settings/DiagnosticsTab';
import { NodesTab } from './settings/NodesTab';
import { RoutingTab } from './settings/RoutingTab';
import { SecurityTab } from './settings/SecurityTab';
import type { SettingsSection, VpnSettingsProps } from './settings/types';

export type { SettingsSection, VpnSettingsProps } from './settings/types';

const NAV_ITEMS: Array<{
  id: SettingsSection;
  labelKey:
    | 'navSecConnection'
    | 'navSecRouting'
    | 'navSecSecurity'
    | 'navSecAccess'
    | 'navSecDiagnostics'
    | 'navSecApp'
    | 'navSecUpdates';
  icon: React.ComponentType<{ className?: string; size?: number }>;
}> = [
  { id: 'connection', labelKey: 'navSecConnection', icon: Server },
  { id: 'routing', labelKey: 'navSecRouting', icon: Route },
  { id: 'security', labelKey: 'navSecSecurity', icon: Shield },
  { id: 'access', labelKey: 'navSecAccess', icon: KeyRound },
  { id: 'diagnostics', labelKey: 'navSecDiagnostics', icon: Stethoscope },
  { id: 'app', labelKey: 'navSecApp', icon: SlidersHorizontal },
  { id: 'updates', labelKey: 'navSecUpdates', icon: HardDriveDownload },
];

export function VpnSettings(props: VpnSettingsProps) {
  const [activeTab, setActiveTab] = useState<SettingsSection>(props.initialSection ?? 'connection');
  const locale = resolveLocale(props.state?.language || 'auto');
  const tr = I18N[locale];

  useEffect(() => {
    if (props.initialSection) setActiveTab(props.initialSection);
  }, [props.initialSection]);

  const scrollSettingsToTop = () => {
    // Reset the shared scroll container so a newly opened section always starts
    // at the top instead of inheriting the previous section's scroll offset.
    document.querySelector('.window-content')?.scrollTo({ top: 0 });
  };

  const handleTabChange = (next: SettingsSection) => {
    if (next === activeTab) {
      scrollSettingsToTop();
      return;
    }
    setActiveTab(next);
    props.onSectionChange?.(next);
    scrollSettingsToTop();
    // The new pane can render taller/shorter after layout; reset once more on
    // the next frame so the sticky sidebar and content start from the top.
    requestAnimationFrame(scrollSettingsToTop);
  };

  const vpnActiveLock =
    props.busy ||
    !!props.status?.myVpnRunning ||
    !!props.status?.systemProxyEnabled ||
    !!props.status?.reconnecting ||
    !!props.status?.proxyProtectionActive;

  const paneMotion = {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    transition: MOTION_TAB,
  };

  return (
    <div className="settings-wrapper" data-desktop="">
      <div className="settings-topbar">
        <button type="button" className="ds-btn ds-btn-ghost" onClick={props.onBackToHome}>
          <ArrowLeft size={15} aria-hidden="true" />
          {tr.profilesBackBtn.replace(/^←\s*/, '')}
        </button>
      </div>

      {/* Narrow viewport single section selector */}
      <div className="settings-mobile-nav">
        <DsSelect
          ariaLabel={tr.settingsSectionsAria}
          value={activeTab}
          onValueChange={(value) => handleTabChange(value as SettingsSection)}
          options={NAV_ITEMS.map(({ id, labelKey }) => ({ value: id, label: tr[labelKey] }))}
        />
      </div>

      <Tabs.Root
        className="settings-shell"
        value={activeTab}
        onValueChange={(value) => handleTabChange(value as SettingsSection)}
        orientation="vertical"
      >
        <aside className="settings-sidebar" aria-label={tr.settingsSectionsAria}>
          <Tabs.List className="settings-nav" aria-label={tr.settingsNavAria}>
            {NAV_ITEMS.map(({ id, labelKey, icon: IconComponent }) => (
                <Tabs.Trigger
                  key={id}
                  value={id}
                  className="settings-nav-item"
                  onClick={() => handleTabChange(id)}
                >
                  <IconComponent className="settings-nav-icon" size={16} />
                  <span className="settings-nav-label">{tr[labelKey]}</span>
                </Tabs.Trigger>
            ))}
          </Tabs.List>
        </aside>

        <div className="settings-content">
          <Tabs.Content value="connection" asChild>
            <motion.div key="tab-connection" className="settings-pane" {...paneMotion}>
              <NodesTab
                state={props.state}
                status={props.status}
                oauthLoggedIn={props.oauthLoggedIn}
                busy={props.busy}
                action={props.action}
                stateLocked={props.stateLocked}
                noNodes={props.noNodes}
                nodeTests={props.nodeTests}
                newIp={props.newIp}
                ipError={props.ipError}
                newIpName={props.newIpName}
                publicIp={props.publicIp}
                checkingPublicIp={props.checkingPublicIp}
                onCheckPublicIp={props.onCheckPublicIp}
                onSelectNode={props.onSelectNode}
                onSecuritySetting={props.onSecuritySetting}
                onRunNodePing={props.onRunNodePing}
                onRedeployWithIps={props.onRedeployWithIps}
                onLoadAllCountries={props.onLoadAllCountries}
                onSetNewIp={props.onSetNewIp}
                onSetNewIpName={props.onSetNewIpName}
                onAddIp={props.onAddIp}
                onRemoveIp={props.onRemoveIp}
              />
            </motion.div>
          </Tabs.Content>

          <Tabs.Content value="routing" asChild>
            <motion.div key="tab-routing" className="settings-pane" {...paneMotion}>
              <RoutingTab
                state={props.state}
                tr={tr}
                busy={props.busy}
                siteToEdit={props.siteToEdit}
                directAppsText={props.directAppsText ?? ''}
                onSecuritySetting={props.onSecuritySetting}
                onPickDirectApp={props.onPickDirectApp}
                onSetDirectAppsText={props.onSetDirectAppsText}
              />
            </motion.div>
          </Tabs.Content>

          <Tabs.Content value="security" asChild>
            <motion.div key="tab-security" className="settings-pane" {...paneMotion}>
              <SecurityTab
                state={props.state}
                tr={tr}
                busy={props.busy}
                stateLocked={props.stateLocked}
                vpnActiveLock={vpnActiveLock}
                confirmRotate={props.confirmRotate}
                chainProxyDraft={props.chainProxyDraft ?? ''}
                onUpdateStateField={props.onUpdateStateField}
                onSecuritySetting={props.onSecuritySetting}
                onSetChainProxyDraft={props.onSetChainProxyDraft}
                onSetConfirmRotate={props.onSetConfirmRotate}
                onRotateKeys={props.onRotateKeys}
              />
            </motion.div>
          </Tabs.Content>

          <Tabs.Content value="access" asChild>
            <motion.div key="tab-access" className="settings-pane" {...paneMotion}>
              <AccessTab
                state={props.state}
                panelUrl={props.panelUrl}
                busy={props.busy}
                copiedKey={props.copiedKey}
                configPreview={props.configPreview ?? null}
                loadingConfigPreview={props.loadingConfigPreview ?? false}
                onCopy={props.onCopy}
                onLoadConfigPreview={props.onLoadConfigPreview}
                onPublishSubscription={props.onPublishSubscription}
                onEditProfileSetup={props.onEditProfileSetup}
                onOpenPanel={props.onOpenPanel}
              />
            </motion.div>
          </Tabs.Content>

          <Tabs.Content value="diagnostics" asChild>
            <motion.div key="tab-diagnostics" className="settings-pane" {...paneMotion}>
              <DiagnosticsTab
                ready={props.vpnReady}
                busy={props.busy}
                checking={props.busy && props.action === 'diagnose'}
                status={props.status}
                directChecks={props.directChecks}
                proxyCheck={props.proxyCheck}
                logs={props.logs}
                leakReport={props.leakReport}
                checkingLeak={props.checkingLeak}
                speedRunning={props.speedRunning}
                speedSizeMb={props.speedSizeMb}
                speedDirection={props.speedDirection}
                speedResult={props.speedResult}
                onRunDiagnostics={props.onRunDiagnostics}
                onRetryRules={props.onRetryRules}
                onRunLeakTest={props.onRunLeakTest}
                onSpeedSizeChange={props.onSpeedSizeChange}
                onSpeedDirectionChange={props.onSpeedDirectionChange}
                onRunSpeedTest={props.onRunSpeedTest}
                onCancelSpeedTest={props.onCancelSpeedTest}
                onEditRuleFromConnections={props.onEditRuleFromConnections}
                onExportDiagnostics={props.onExportDiagnostics}
              />
            </motion.div>
          </Tabs.Content>

          <Tabs.Content value="app" asChild>
            <motion.div key="tab-app" className="settings-pane" {...paneMotion}>
              <AppTab
                state={props.state}
                status={props.status}
                tr={tr}
                busy={props.busy}
                action={props.action}
                vpnReady={props.vpnReady}
                noNodes={props.noNodes}
                tgHost={props.tgHost}
                tgPort={props.tgPort}
                onUpdateStateField={props.onUpdateStateField}
                onToggleTgProxy={props.onToggleTgProxy}
                onOpenTips={props.onOpenTips}
              />
            </motion.div>
          </Tabs.Content>

          <Tabs.Content value="updates" asChild>
            <motion.div key="tab-updates" className="settings-pane" {...paneMotion}>
              <BackupTab
                state={props.state}
                locale={locale}
                tr={tr}
                oauthLoggedIn={props.oauthLoggedIn}
                busy={props.busy}
                stateLocked={props.stateLocked}
                portablePass={props.portablePass}
                updateInfo={props.updateInfo}
                checkingUpdate={props.checkingUpdate}
                downloadingUpdate={props.downloadingUpdate ?? false}
                updateMessage={props.updateMessage}
                upgradingBpb={props.upgradingBpb ?? false}
                onHideUpdate={props.onHideUpdate}
                onSetPortablePass={props.onSetPortablePass}
                onExportPortable={props.onExportPortable}
                onImportPortable={props.onImportPortable}
                onBackup={props.onBackup}
                onRestore={props.onRestore}
                onCheckUpdates={props.onCheckUpdates}
                onDownloadUpdate={props.onDownloadUpdate}
                onUpgradeBpb={props.onUpgradeBpb}
              />
            </motion.div>
          </Tabs.Content>
        </div>
      </Tabs.Root>
    </div>
  );
}
