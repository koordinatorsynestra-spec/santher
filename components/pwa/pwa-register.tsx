'use client';

import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let deferredPromptSingleton: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<
  (prompt: BeforeInstallPromptEvent | null) => void
>();

function notifyPromptListeners(prompt: BeforeInstallPromptEvent | null) {
  deferredPromptSingleton = prompt;
  for (const listener of Array.from(promptListeners)) {
    listener(prompt);
  }
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = window.matchMedia?.('(display-mode: standalone)')?.matches;
  const iosStandalone =
    'standalone' in window.navigator &&
    Boolean((window.navigator as { standalone?: boolean }).standalone);
  return Boolean(mq || iosStandalone);
}

/**
 * Registers `/sw.js` in production and listens globally for `beforeinstallprompt`
 * so the sidebar footer can display a subtle "Install App" trigger when eligible.
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let cleanupSw = () => {};
    if (
      process.env.NODE_ENV === 'production' &&
      'serviceWorker' in navigator
    ) {
      const hadControllerOnBoot = Boolean(navigator.serviceWorker.controller);
      let swRegistration: ServiceWorkerRegistration | null = null;
      let handledControllerChange = false;

      const onControllerChange = () => {
        if (!hadControllerOnBoot || handledControllerChange) return;
        handledControllerChange = true;
        try {
          const lastReload = Number(
            window.sessionStorage.getItem('sw_pwa_reloaded_at') || '0'
          );
          if (Date.now() - lastReload < 15_000) return;
          window.sessionStorage.setItem(
            'sw_pwa_reloaded_at',
            String(Date.now())
          );
        } catch {
          // Ignore sessionStorage restrictions
        }
        window.location.reload();
      };

      const onVisibilityUpdate = () => {
        if (document.visibilityState === 'visible' && swRegistration) {
          void swRegistration.update().catch(() => {});
        }
      };

      navigator.serviceWorker.addEventListener(
        'controllerchange',
        onControllerChange
      );
      document.addEventListener('visibilitychange', onVisibilityUpdate);

      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then((reg) => {
          swRegistration = reg;
          void reg.update().catch(() => {});
        })
        .catch(() => {
          // Non-fatal: SW registration skipped in restricted webviews.
        });

      cleanupSw = () => {
        navigator.serviceWorker.removeEventListener(
          'controllerchange',
          onControllerChange
        );
        document.removeEventListener('visibilitychange', onVisibilityUpdate);
      };
    }

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      if (!isRunningStandalone()) {
        notifyPromptListeners(e as BeforeInstallPromptEvent);
      }
    };

    const onAppInstalled = () => {
      notifyPromptListeners(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      cleanupSw();
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  return null;
}

/**
 * Subtle sidebar footer button shown ONLY when `beforeinstallprompt` has fired
 * and the app is not already installed / running in standalone mode.
 */
export function PwaInstallButton({
  isSidebarPinned,
}: {
  isSidebarPinned: boolean;
}) {
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(() => deferredPromptSingleton);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (isRunningStandalone()) {
      setInstalled(true);
      return;
    }
    setInstallPrompt(deferredPromptSingleton);
    const handler = (p: BeforeInstallPromptEvent | null) => {
      setInstallPrompt(p);
      if (!p && isRunningStandalone()) setInstalled(true);
    };
    promptListeners.add(handler);
    return () => {
      promptListeners.delete(handler);
    };
  }, []);

  if (installed || !installPrompt) return null;

  const handleInstall = async () => {
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        notifyPromptListeners(null);
        setInstalled(true);
      }
    } catch {
      // User dismissed or browser declined prompt.
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleInstall()}
      aria-label="Install App"
      className={`sw-nav-item flex h-10 w-full items-center hover:bg-[#845E7D]/[0.07] dark:hover:bg-white/[0.04] ${
        isSidebarPinned
          ? 'rounded-2xl'
          : 'rounded-full group-hover/rail:rounded-2xl'
      }`}
    >
      <span className="flex h-10 w-11 shrink-0 items-center justify-center text-[#845E7D] dark:text-[#C99EC2]">
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" x2="12" y1="15" y2="3" />
        </svg>
      </span>
      <span
        className={`text-xs font-medium transition-all duration-200 whitespace-nowrap ${
          isSidebarPinned
            ? 'opacity-100 translate-x-0'
            : 'opacity-0 translate-x-2 group-hover/rail:opacity-100 group-hover/rail:translate-x-0'
        }`}
      >
        Install App
      </span>
    </button>
  );
}
