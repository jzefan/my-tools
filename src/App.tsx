import { useState, useEffect, useCallback } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Sidebar } from './components/Sidebar';
import { WorkspaceTabs } from './components/WorkspaceTabs';
import { HomeView } from './components/home/HomeView';
import { api, isTauriEnvironment } from './services/api';
import { QuickMergeScreen } from './plugins/QuickMergeScreen';
import { SuiteSlot } from './plugins/SuiteSlot';
import { IntegrationStatus, LaunchContext } from './types';
import {
  SuiteId,
  ActiveTabId,
  getDefaultSuite,
  getEnabledSuites,
  isSuiteEnabled,
  resolveLaunchTarget,
} from './suites';
import './App.css';

interface OpenModule {
  suiteId: SuiteId;
  tab: ActiveTabId;
}

const OPEN_MODULES_STORAGE_KEY = 'doc_tools_open_modules';
const ACTIVE_SUITE_STORAGE_KEY = 'doc_tools_active_suite';
const IS_HOME_VIEW_STORAGE_KEY = 'doc_tools_is_home_view';

function getStoredOpenModules(enabledSuites: { id: string }[]): OpenModule[] | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = localStorage.getItem(OPEN_MODULES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const enabledIds = new Set(enabledSuites.map((s) => s.id));
        return parsed.filter(
          (m): m is OpenModule =>
            Boolean(m && typeof m.suiteId === 'string' && enabledIds.has(m.suiteId))
        );
      }
    }
  } catch (e) {
    console.error('Failed to load saved open modules:', e);
  }
  return null;
}

export function App() {
  const enabledSuites = getEnabledSuites();
  const defaultSuite = getDefaultSuite();
  const multiSuite = enabledSuites.length > 1;
  const [openModules, setOpenModules] = useState<OpenModule[]>(() => {
    if (!multiSuite) {
      return [{ suiteId: defaultSuite.id, tab: defaultSuite.defaultTab }];
    }
    const saved = getStoredOpenModules(enabledSuites);
    if (saved !== null) {
      return saved;
    }
    return [];
  });
  const [activeSuite, setActiveSuite] = useState<SuiteId>(() => {
    if (!multiSuite) return defaultSuite.id;
    const savedModules = getStoredOpenModules(enabledSuites);
    try {
      const saved = localStorage.getItem(ACTIVE_SUITE_STORAGE_KEY) as SuiteId | null;
      if (
        saved &&
        isSuiteEnabled(saved) &&
        (!savedModules || savedModules.length === 0 || savedModules.some((m) => m.suiteId === saved))
      ) {
        return saved;
      }
    } catch {}
    return savedModules?.[0]?.suiteId ?? defaultSuite.id;
  });
  const [isHomeView, setIsHomeView] = useState<boolean>(() => {
    if (!multiSuite) return false;
    const savedModules = getStoredOpenModules(enabledSuites);
    if (savedModules === null || savedModules.length === 0) {
      return true;
    }
    try {
      const savedHome = localStorage.getItem(IS_HOME_VIEW_STORAGE_KEY);
      if (savedHome !== null) {
        return JSON.parse(savedHome) === true;
      }
    } catch {}
    return false;
  });
  const [launchContext, setLaunchContext] = useState<LaunchContext | null>(null);
  const [integrationStatus, setIntegrationStatus] = useState<IntegrationStatus | null>(null);
  const [isQuickMergeMode, setIsQuickMergeMode] = useState<boolean>(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);

  const activeTab =
    openModules.find((module) => module.suiteId === activeSuite)?.tab ?? defaultSuite.defaultTab;

  const openSuite = useCallback((suiteId: SuiteId, initialTab?: ActiveTabId) => {
    const suite = getEnabledSuites().find((item) => item.id === suiteId);
    if (!suite || !isSuiteEnabled(suiteId)) return;
    setOpenModules((prev) => {
      const existing = prev.find((module) => module.suiteId === suiteId);
      const tab = initialTab ?? existing?.tab ?? suite.defaultTab;
      if (existing && existing.tab === tab) return prev;
      if (existing) {
        return prev.map((module) => (module.suiteId === suiteId ? { suiteId, tab } : module));
      }
      return [...prev, { suiteId, tab }];
    });
    for (const item of getEnabledSuites()) {
      if (item.id === suiteId) item.onActivate?.();
      else item.onDeactivate?.();
    }
    setActiveSuite(suiteId);
    setIsHomeView(false);
  }, []);

  const handleReturnHome = useCallback(() => {
    for (const item of getEnabledSuites()) item.onDeactivate?.();
    setIsHomeView(true);
  }, []);

  const closeSuite = useCallback(
    (suiteId: SuiteId) => {
      const idx = openModules.findIndex((module) => module.suiteId === suiteId);
      if (idx < 0) return;
      const next = openModules.filter((module) => module.suiteId !== suiteId);
      setOpenModules(next);
      if (!isHomeView && activeSuite === suiteId) {
        getEnabledSuites().find((item) => item.id === suiteId)?.onDeactivate?.();
      }
      if (isHomeView || activeSuite !== suiteId) return;
      const neighbor = next[idx] ?? next[idx - 1];
      if (neighbor) setActiveSuite(neighbor.suiteId);
      else setIsHomeView(true);
    },
    [openModules, isHomeView, activeSuite]
  );

  const updateSuiteTab = useCallback((suiteId: SuiteId, tab: ActiveTabId) => {
    setOpenModules((prev) =>
      prev.map((module) => (module.suiteId === suiteId ? { ...module, tab } : module))
    );
  }, []);

  const handleSelectTab = useCallback(
    (tab: ActiveTabId) => {
      updateSuiteTab(activeSuite, tab);
    },
    [activeSuite, updateSuiteTab]
  );

  // Refresh system integration status
  const refreshIntegrationStatus = useCallback(async () => {
    try {
      const status = await api.getIntegrationStatus();
      setIntegrationStatus(status);
    } catch (err) {
      console.error('Failed to get integration status:', err);
    }
  }, []);

  // Handle entering quick merge mode (compact floating modal over Finder)
  const enterQuickMergeMode = useCallback(async (_ctx: LaunchContext) => {
    setIsQuickMergeMode(true);
    if (!isTauriEnvironment()) return;
    try {
      const win = getCurrentWindow();
      await win.show();
      await win.unminimize();
      await win.setFocus();
      await api.setWindowMode('compact');
    } catch {
      // fallback
    }
  }, []);

  // Handle expanding to full studio
  const handleExpandToFullStudio = useCallback(async () => {
    setIsQuickMergeMode(false);
    if (isSuiteEnabled('docs')) openSuite('docs', 'merge');
    else setIsHomeView(false);
    try {
      await api.setWindowMode('full');
    } catch {
      // fallback
    }
  }, [openSuite]);

  // Persist opened modules and navigation state across restarts
  useEffect(() => {
    if (!multiSuite) return;
    try {
      localStorage.setItem(OPEN_MODULES_STORAGE_KEY, JSON.stringify(openModules));
    } catch (e) {
      console.error('Failed to persist open modules:', e);
    }
  }, [openModules, multiSuite]);

  useEffect(() => {
    if (!multiSuite) return;
    try {
      localStorage.setItem(ACTIVE_SUITE_STORAGE_KEY, activeSuite);
    } catch (e) {
      console.error('Failed to persist active suite:', e);
    }
  }, [activeSuite, multiSuite]);

  useEffect(() => {
    if (!multiSuite) return;
    try {
      localStorage.setItem(IS_HOME_VIEW_STORAGE_KEY, JSON.stringify(isHomeView));
    } catch (e) {
      console.error('Failed to persist isHomeView:', e);
    }
  }, [isHomeView, multiSuite]);

  // Handle close in quick merge mode (dismiss floating HUD)
  const handleClose = useCallback(async () => {
    if (!isTauriEnvironment()) return;
    try {
      const win = getCurrentWindow();
      await win.hide();
    } catch {
      // ignore
    }
  }, []);

  // Check launch context on mount
  useEffect(() => {
    const init = async () => {
      try {
        const ctx = await api.getLaunchContext();
        setLaunchContext(ctx);

        if (
          isSuiteEnabled('docs') &&
          ctx.initial_paths &&
          ctx.initial_paths.length > 0 &&
          ctx.initial_action === 'merge'
        ) {
          // Enter embedded compact in-place mode directly
          enterQuickMergeMode(ctx);
        } else if (
          (ctx.initial_paths && ctx.initial_paths.length > 0) ||
          (ctx.initial_action && ctx.initial_action !== 'browse')
        ) {
          const target = resolveLaunchTarget(ctx.initial_action);
          openSuite(target.suiteId, target.tab);
        }
      } catch (err) {
        console.error('Failed to get launch context:', err);
      }
      refreshIntegrationStatus();
    };
    init();
  }, [enterQuickMergeMode, refreshIntegrationStatus, openSuite]);

  // Poll for pending actions (when triggered from Finder right-click while running)
  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const pending = await api.pollPendingAction();
        if (pending) {
          setLaunchContext(pending);
          if (
            isSuiteEnabled('docs') &&
            pending.initial_action === 'merge' &&
            pending.initial_paths.length > 0
          ) {
            enterQuickMergeMode(pending);
          } else {
            setIsQuickMergeMode(false);
            api.setWindowMode('full');
            const target = resolveLaunchTarget(pending.initial_action);
            openSuite(target.suiteId, target.tab);
          }
        }
      } catch {
        // ignore polling errors
      }
    }, 1500);

    return () => clearInterval(interval);
  }, [enterQuickMergeMode, openSuite]);

  const quickMergePlugin = enabledSuites.find((suite) => suite.quickMerge);
  if (isQuickMergeMode && quickMergePlugin) {
    return (
      <QuickMergeScreen
        plugin={quickMergePlugin}
        launch={launchContext}
        onExpand={handleExpandToFullStudio}
        onClose={handleClose}
      />
    );
  }

  const showHome = multiSuite && isHomeView;
  const activePlugin = enabledSuites.find((suite) => suite.id === activeSuite);
  const immersive = !showHome && !!activePlugin?.fullscreen;

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-100 dark:bg-slate-900 text-slate-900 dark:text-slate-100 antialiased font-sans">
      {multiSuite && !immersive && !showHome && (
        <WorkspaceTabs
          suites={enabledSuites}
          openIds={openModules.map((module) => module.suiteId)}
          activeId={activeSuite}
          onSelectHome={handleReturnHome}
          onSelect={(suiteId) => openSuite(suiteId)}
          onClose={closeSuite}
          onOpen={(suiteId) => openSuite(suiteId)}
        />
      )}

      {multiSuite && (
        <div className={showHome ? 'flex flex-1 min-h-0' : 'hidden'}>
          <HomeView
            onEnterSuite={openSuite}
            openSuiteIds={openModules.map((module) => module.suiteId)}
            compact
            tabs={
              <WorkspaceTabs
                embedded
                suites={enabledSuites}
                openIds={openModules.map((module) => module.suiteId)}
                activeId={null}
                onSelectHome={handleReturnHome}
                onSelect={(suiteId) => openSuite(suiteId)}
                onClose={closeSuite}
                onOpen={(suiteId) => openSuite(suiteId)}
              />
            }
          />
        </div>
      )}

      <div className={showHome ? 'hidden' : 'flex flex-1 min-h-0'}>
      {openModules.length > 0 && <>
      {!immersive && <Sidebar
        activeSuite={activeSuite}
        activeTab={activeTab}
        setActiveTab={handleSelectTab}
        integrationStatus={integrationStatus}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        flushTop={multiSuite}
      />}

      <main className="flex-1 flex flex-col h-full overflow-hidden bg-white dark:bg-slate-950">
        {openModules.map((module) => {
          const plugin = enabledSuites.find((suite) => suite.id === module.suiteId);
          if (!plugin) return null;
          return (
            <SuiteSlot
              key={plugin.id}
              plugin={plugin}
              active={!showHome && activeSuite === plugin.id}
              tab={module.tab}
              onTabChange={(tab) => updateSuiteTab(plugin.id, tab)}
              launch={launchContext}
              integrationStatus={integrationStatus}
              refreshIntegrationStatus={refreshIntegrationStatus}
              onExit={multiSuite ? handleReturnHome : undefined}
            />
          );
        })}
      </main>
      </>}
      </div>
    </div>
  );
}

export default App;
