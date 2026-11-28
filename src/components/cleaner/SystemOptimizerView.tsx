import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Power,
  RefreshCw,
  Server,
  Shield,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  OptimizerScanResult,
  StartupItem,
  SystemServiceItem,
} from '../../types/cleaner';
import { cleanerApi } from '../../services/cleanerApi';
import { alertDialog, confirmDialog } from '../../utils/dialog';

type OptimizerTab = 'startup' | 'services';

const STATUS_LABEL: Record<string, string> = {
  running: '运行中',
  stopped: '已停止',
  stopping: '正在停止',
  unknown: '未知',
};

const START_TYPE_LABEL: Record<string, string> = {
  auto: '自动',
  manual: '手动',
  disabled: '已禁用',
  unknown: '未知',
};

export const SystemOptimizerView: React.FC = () => {
  const [data, setData] = useState<OptimizerScanResult | null>(null);
  const [activeTab, setActiveTab] = useState<OptimizerTab>('startup');
  const [isLoading, setIsLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await cleanerApi.scanSystemOptimizer();
      setData(res);
    } catch (err) {
      await alertDialog(`扫描失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const startupItems = data?.startup_items ?? [];
  const services = data?.services ?? [];
  const isWin = data?.platform === 'windows';

  const recommendedActiveServices = useMemo(
    () =>
      services.filter(
        (s) => s.recommended_disable && (s.status !== 'stopped' || s.start_type !== 'disabled')
      ),
    [services]
  );

  const handleToggleStartup = async (item: StartupItem) => {
    if (item.protected || busyKey) return;
    setBusyKey(`toggle:${item.id}`);
    setBanner(null);
    try {
      const res = await cleanerApi.setStartupItemEnabled(item.id, !item.enabled);
      setBanner({ ok: res.success, text: res.message });
      await load();
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteStartup = async (item: StartupItem) => {
    if (item.protected || busyKey) return;
    const ok = await confirmDialog(`确定移除启动项「${item.name}」吗？`);
    if (!ok) return;
    setBusyKey(`del:${item.id}`);
    setBanner(null);
    try {
      const res = await cleanerApi.deleteStartupItem(item.id);
      setBanner({ ok: res.success, text: res.message });
      await load();
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleService = async (svc: SystemServiceItem) => {
    if (busyKey) return;
    const shouldDisable = svc.start_type !== 'disabled' || svc.status !== 'stopped';
    if (shouldDisable) {
      const ok = await confirmDialog(`确定关闭并禁用服务「${svc.display_name}」吗？`);
      if (!ok) return;
    }
    setBusyKey(`svc:${svc.name}`);
    setBanner(null);
    try {
      const res = await cleanerApi.setWindowsServiceState(svc.name, shouldDisable);
      setBanner({ ok: res.success, text: res.message });
      await load();
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleBatchDisableRecommended = async () => {
    if (recommendedActiveServices.length === 0 || busyKey) return;
    const ok = await confirmDialog(
      `确定一键关闭 ${recommendedActiveServices.length} 项推荐优化的非必要服务吗？`
    );
    if (!ok) return;
    setBusyKey('batch_svc');
    setBanner(null);
    try {
      const res = await cleanerApi.batchDisableWindowsServices(
        recommendedActiveServices.map((s) => s.name)
      );
      setBanner({ ok: res.success, text: res.message });
      await load();
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full min-h-0 overflow-hidden bg-slate-50/50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 select-none">
      {/* Header */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-violet-500" />
            <span className="text-sm font-semibold">启动项与系统服务</span>
            <span className="text-[11px] font-mono text-slate-400">
              启动项 {startupItems.length} · 服务 {services.length}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === 'services' && recommendedActiveServices.length > 0 && (
              <button
                type="button"
                disabled={busyKey !== null || isLoading}
                onClick={() => void handleBatchDisableRecommended()}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Power className="w-3.5 h-3.5" />
                <span>一键关闭推荐项 ({recommendedActiveServices.length})</span>
              </button>
            )}
            <button
              type="button"
              disabled={isLoading || busyKey !== null}
              onClick={() => void load()}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-indigo-500' : ''}`} />
              <span>{isLoading ? '扫描中...' : '刷新'}</span>
            </button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('startup')}
            className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
              activeTab === 'startup'
                ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            启动项 ({startupItems.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('services')}
            className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
              activeTab === 'services'
                ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            非必要服务 ({services.length})
          </button>
        </div>

        {banner && (
          <div
            className={`px-3 py-2 rounded-xl border flex items-center justify-between text-xs ${
              banner.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
            }`}
          >
            <div className="flex items-center gap-2">
              {banner.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-[11px] hover:underline cursor-pointer"
            >
              关闭
            </button>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2">
        {isLoading && !data && (
          <div className="h-56 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <RefreshCw className="w-5 h-5 animate-spin text-indigo-500" />
            <span>正在扫描...</span>
          </div>
        )}

        {activeTab === 'startup' && data && startupItems.length === 0 && (
          <div className="h-56 flex items-center justify-center text-xs text-slate-400">
            未发现开机启动项
          </div>
        )}

        {activeTab === 'startup' &&
          startupItems.map((item) => {
            const busy = busyKey === `toggle:${item.id}` || busyKey === `del:${item.id}`;
            return (
              <div
                key={item.id}
                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {item.name}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 shrink-0">
                      {item.location}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                        item.enabled
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                      }`}
                    >
                      {item.enabled ? '已启用' : '已禁用'}
                    </span>
                    {item.protected && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 shrink-0">
                        <Shield className="w-3 h-3" /> 系统保护
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5" title={item.command}>
                    {item.command}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isWin && (
                    <button
                      type="button"
                      disabled={item.protected || busy}
                      onClick={() => void handleToggleStartup(item)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {item.enabled ? '禁用' : '启用'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={item.protected || busy}
                    onClick={() => void handleDeleteStartup(item)}
                    title={item.protected ? '系统保护项' : '移除启动项'}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}

        {activeTab === 'services' && data && services.length === 0 && (
          <div className="h-56 flex flex-col items-center justify-center gap-1 text-xs text-slate-400">
            <Server className="w-6 h-6 text-slate-300 dark:text-slate-600 mb-1" />
            <span>{isWin ? '未检测到可优化的系统服务' : 'Windows 系统服务优化仅在 Windows 平台可用'}</span>
          </div>
        )}

        {activeTab === 'services' &&
          services.map((svc) => {
            const isDisabled = svc.start_type === 'disabled' && svc.status === 'stopped';
            const busy = busyKey === `svc:${svc.name}` || busyKey === 'batch_svc';
            return (
              <div
                key={svc.name}
                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {svc.display_name}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded ${
                        svc.status === 'running'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      {STATUS_LABEL[svc.status] ?? svc.status}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                      启动类型：{START_TYPE_LABEL[svc.start_type] ?? svc.start_type}
                    </span>
                    {svc.recommended_disable && !isDisabled && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                        推荐关闭
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate mt-0.5">
                    {svc.description}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleService(svc)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0 cursor-pointer disabled:opacity-40 ${
                    isDisabled
                      ? 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      : 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 dark:hover:bg-rose-900/60'
                  }`}
                >
                  {isDisabled ? (svc.can_restore ? '恢复启动类型' : '设为手动启动') : '关闭服务'}
                </button>
              </div>
            );
          })}
      </div>
    </div>
  );
};
