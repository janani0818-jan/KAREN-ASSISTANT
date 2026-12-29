import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { canInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (canInstall) {
    return (
      <button
        type="button"
        onClick={() => void promptInstall()}
        className={`inline-flex items-center gap-1.5 rounded-xl border border-[#C5A46D]/40 bg-[#C5A46D]/12 text-[#E6E8ED] transition-colors hover:bg-[#C5A46D]/22 whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5 text-[11px] font-medium' : 'px-3.5 py-2 text-xs font-semibold'
        }`}
        title="Install KAREN AI as an app on this device"
        data-testid="pwa-install-btn"
      >
        <Download className="h-3.5 w-3.5 shrink-0 text-[#C5A46D]" />
        <span>{compact ? 'Install' : 'Install App'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={`inline-flex items-center gap-1.5 rounded-xl border border-[#C5A46D]/40 bg-[#C5A46D]/12 text-[#E6E8ED] transition-colors hover:bg-[#C5A46D]/22 whitespace-nowrap ${
            compact ? 'px-2.5 py-1.5 text-[11px] font-medium' : 'px-3.5 py-2 text-xs font-semibold'
          }`}
          title="Install KAREN AI on iPhone or iPad"
        >
          <Download className="h-3.5 w-3.5 shrink-0 text-[#C5A46D]" />
          <span>Install</span>
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="pwa-ios-install-title"
              className="karen-glass w-full max-w-sm rounded-2xl p-6 text-[#E6E8ED] shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 id="pwa-ios-install-title" className="font-display text-base font-semibold">
                  Install KAREN AI
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Close install instructions"
                  className="rounded-lg p-1 text-[#9299A5] hover:bg-[#171B23] hover:text-[#E6E8ED]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-[#9299A5]">
                1. Tap the <strong className="text-[#E6E8ED]">Share</strong> button in Safari&apos;s toolbar.
                <br />
                2. Scroll down and tap <strong className="text-[#E6E8ED]">Add to Home Screen</strong>.
                <br />
                3. Launch <strong className="text-[#E6E8ED]">KAREN AI</strong> in standalone mode.
              </p>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="karen-btn-gold mt-5 w-full rounded-xl py-2.5 text-xs font-semibold"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
