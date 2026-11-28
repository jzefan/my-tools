export function isWindows(): boolean {
  if (typeof window !== 'undefined' && typeof window.location !== 'undefined') {
    try {
      const param = new URLSearchParams(window.location.search).get('platform');
      if (param === 'windows') return true;
      if (param === 'macos') return false;
    } catch {
      // ignore
    }
  }
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  return /Windows|Win32|Win64|WOW64/i.test(ua) || /^Win/i.test(platform);
}

export function isMac(): boolean {
  return !isWindows();
}

export function revealLabel(): string {
  return isWindows() ? '在资源管理器中显示' : '在访达中显示';
}

export function trashLabel(): string {
  return isWindows() ? '回收站' : '废纸篓';
}

export function applyPlatformAttribute(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.platform = isWindows() ? 'windows' : 'macos';
}
