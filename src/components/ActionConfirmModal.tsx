import { useState } from 'react';
import { Check, Copy, ExternalLink, ShieldAlert, Terminal, X } from 'lucide-react';
import { validateApprovedUrl } from '../lib/karenLogic';

export interface PendingActionDialog {
  label: string;
  kind: 'website' | 'desktop_app';
  target: string;
  commandHint?: string;
  reason?: string;
  onConfirm?: () => void;
  onCancel?: () => void;
}

interface ActionConfirmModalProps {
  action: PendingActionDialog | null;
  onClose: () => void;
}

export function ActionConfirmModal({ action, onClose }: ActionConfirmModalProps) {
  const [copied, setCopied] = useState(false);

  if (!action) return null;

  const isWebsite = action.kind === 'website';
  const urlCheck = isWebsite ? validateApprovedUrl(action.target) : { valid: false };

  const handleCancel = () => {
    action.onCancel?.();
    onClose();
  };

  const handleCopyCommand = async () => {
    const cmd = action.commandHint || action.target;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="action-confirm-title"
    >
      <div className="w-full max-w-md rounded-xl border border-[#E6E8ED]/14 bg-[#171B23] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#C5A46D]/10 text-[#C5A46D]">
              {isWebsite ? <ExternalLink className="h-4 w-4" /> : <Terminal className="h-4 w-4" />}
            </div>
            <div>
              <h2 id="action-confirm-title" className="text-base font-semibold text-[#E6E8ED]">
                Confirm action
              </h2>
              <p className="text-xs text-[#9299A5]">
                {isWebsite ? 'Approved website link' : 'Windows ARM64 desktop launcher'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close confirmation dialog"
            className="rounded-lg p-1.5 text-[#9299A5] transition-colors hover:bg-[#1E232E] hover:text-[#E6E8ED]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-3 border-t border-[#E6E8ED]/10 pt-4 text-sm text-[#C9CED8]">
          <p>
            Open <span className="font-semibold text-[#E6E8ED]">{action.label}</span>
            {action.reason ? ` — ${action.reason}` : '.'}
          </p>

          <div className="rounded-lg bg-[#090B10] px-3 py-2 font-mono text-xs text-[#C5A46D] break-all">
            {isWebsite ? action.target : action.commandHint || action.target}
          </div>

          {!isWebsite && (
            <div className="flex items-start gap-2 text-xs text-[#9299A5]">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                Browsers cannot silently run local Windows executables. Copy the PowerShell command below or run it on your Dell Inspiron 14.
              </span>
            </div>
          )}
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={handleCancel}
            className="rounded-lg border border-[#E6E8ED]/14 px-4 py-2 text-xs font-medium text-[#C9CED8] transition-colors hover:bg-[#1E232E] hover:text-[#E6E8ED] whitespace-nowrap"
          >
            Cancel
          </button>

          {isWebsite && urlCheck.valid ? (
            <a
              href={urlCheck.normalized}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                action.onConfirm?.();
                onClose();
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-[#C5A46D] px-4 py-2 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#D6BA88] whitespace-nowrap"
            >
              <span>Open link</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : (
            <button
              type="button"
              onClick={() => {
                handleCopyCommand();
                action.onConfirm?.();
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-[#C5A46D] px-4 py-2 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#D6BA88] whitespace-nowrap"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy command'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
