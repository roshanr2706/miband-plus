import { Component, ErrorInfo, ReactNode } from 'react';
import { resolveInitialLang } from '../lib/connection';
import type { Lang } from '../lib/i18n';
import { displayRemoteError } from '../lib/remoteError';

const FALLBACK_TEXT: Record<Lang, { title: string; desc: string; reload: string }> = {
  en: {
    title: 'Something went wrong',
    desc: 'The app encountered an unexpected error while rendering this view.',
    reload: 'Reload App',
  },
  'zh-TW': {
    title: '畫面發生未預期的錯誤',
    desc: '應用程式暫時無法顯示此畫面，請重新載入再試一次。',
    reload: '重新載入',
  },
  'zh-CN': {
    title: '页面发生未预期的错误',
    desc: '应用暂时无法显示此页面，请重新加载再试一次。',
    reload: '重新加载',
  },
};

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[MiBand Pulse] Uncaught render error:', error, info.componentStack);
  }

  private handleReload = (): void => {
    this.setState({ hasError: false, message: '' });
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    // Same choice as the app (URL ?lang=, saved choice, then browser), so an English app never
    // shows a Chinese error page. Strings stay inline: locale chunks may not have loaded.
    const lang = resolveInitialLang();
    const text = FALLBACK_TEXT[lang];
    const title = text.title;
    const desc = text.desc;
    const reloadLabel = text.reload;
    const message = displayRemoteError(this.state.message, lang);

    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-100 p-6 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-zinc-200 bg-surface-low p-6 text-center shadow-sm dark:border-zinc-800">
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{desc}</p>
          {message && (
            <p className="text-xs font-mono text-rose-600 dark:text-rose-400 bg-rose-500/10 rounded-lg px-3 py-2 break-words">
              {message}
            </p>
          )}
          <button
            type="button"
            onClick={this.handleReload}
            className="inline-flex items-center justify-center rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-medium px-5 py-2.5 transition dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            {reloadLabel}
          </button>
        </div>
      </div>
    );
  }
}
