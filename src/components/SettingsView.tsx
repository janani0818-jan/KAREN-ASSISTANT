import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  Plus,
  Terminal,
  Trash2,
} from 'lucide-react';
import { CloudSyncPanel } from './CloudSyncPanel';
import type { CloudPullResult } from '../lib/cloudSync';
import { formatUptime, validateApprovedUrl } from '../lib/karenLogic';
import { SUPPORTED_VOICE_LANGUAGES } from '../lib/voiceLogic';
import type {
  AllowedModel,
  ApprovedAction,
  Conversation,
  KarenSettings,
  MemoryItem,
  MemoryRetentionPolicy,
  NavSection,
  NoteItem,
  ServerStatus,
  SystemTelemetry,
  ThinkingLevel,
} from '../types';

type SettingsTab = 'ai' | 'cloud' | 'actions' | 'system' | 'roadmap';

interface SettingsViewProps {
  settings: KarenSettings;
  status: ServerStatus | null;
  telemetry: SystemTelemetry | null;
  actions: ApprovedAction[];
  memories: MemoryItem[];
  notes: NoteItem[];
  conversations: Conversation[];
  isOnline: boolean;
  onUpdateSettings: (patch: Partial<KarenSettings>) => Promise<void>;
  onMergeCloudRecords: (pulled: CloudPullResult) => Promise<{
    addedMemories: number;
    addedNotes: number;
  }>;
  onCreateAction: (input: {
    label: string;
    kind: 'website' | 'desktop_app';
    target: string;
    commandHint?: string;
    description?: string;
  }) => Promise<void>;
  onToggleAction: (id: string, enabled: boolean) => Promise<void>;
  onDeleteAction: (id: string) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onNavigate?: (section: NavSection) => void;
}

const ROADMAP_PHASES = [
  { phase: 'Phase 1', title: 'Laptop AI Assistant Foundation', status: 'Active' },
  { phase: 'Phase 2', title: 'Android Phone Camera Integration over Wi-Fi', status: 'Active' },
  { phase: 'Phase 3', title: 'Standalone Mobile Assistant & Vision HUD', status: 'Active' },
  { phase: 'Phase 4', title: 'Multimodal Voice, Camera & Text Interaction', status: 'Planned' },
  { phase: 'Phase 5', title: 'Advanced Memory & Permissioned Automation', status: 'Planned' },
  { phase: 'Phase 6', title: 'External Services & Internet Connectors', status: 'Planned' },
  { phase: 'Phase 7', title: 'Autonomous Task Workflows with Approvals', status: 'Planned' },
  { phase: 'Phase 8', title: 'Smart-Glasses Communication Bridge', status: 'Planned' },
  { phase: 'Phase 9', title: 'Clip-On Optical Heads-Up Display', status: 'Planned' },
  { phase: 'Phase 10', title: 'Wearable Power & Thermal Optimisation', status: 'Planned' },
];

const ARM64_COMPAT_NOTES = [
  { component: 'Python 3.12+ (ARM64)', note: 'Install official Windows ARM64 installer, not x64 emulation.' },
  { component: 'PySide6 / Qt Desktop UI', note: 'Verify native win_arm64 wheel availability or fall back to PyWebView / Edge WebView2.' },
  { component: 'SQLite (data/karen.db)', note: 'Built into Python standard library and Node 22 — zero extra native binaries.' },
  { component: 'HTTP / AI SDK client', note: 'Pure Python/TypeScript REST and SSE streaming clients run natively on Snapdragon X Plus.' },
  { component: 'Wake-word & Audio', note: 'Test sounddevice / PyAudio ARM64 wheels first; keep push-to-talk always enabled as fallback.' },
];

export function SettingsView({
  settings,
  status,
  telemetry,
  actions,
  memories,
  notes,
  conversations,
  isOnline,
  onUpdateSettings,
  onMergeCloudRecords,
  onCreateAction,
  onToggleAction,
  onDeleteAction,
  onClearHistory,
  onNavigate,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('ai');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [a11y, setA11y] = useState<{
    largeText: boolean;
    highContrast: boolean;
    reduceMotion: boolean;
  }>(() => {
    try {
      const raw = localStorage.getItem('karen_a11y_prefs_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{
          largeText: boolean;
          highContrast: boolean;
          reduceMotion: boolean;
        }>;
        return {
          largeText: Boolean(parsed.largeText),
          highContrast: Boolean(parsed.highContrast),
          reduceMotion: Boolean(parsed.reduceMotion),
        };
      }
    } catch {
      // ignore storage errors
    }
    return { largeText: false, highContrast: false, reduceMotion: false };
  });

  useEffect(() => {
    const root = document.documentElement.classList;
    root.toggle('karen-text-large', a11y.largeText);
    root.toggle('karen-high-contrast', a11y.highContrast);
    root.toggle('karen-reduced-motion', a11y.reduceMotion);
    try {
      localStorage.setItem('karen_a11y_prefs_v1', JSON.stringify(a11y));
    } catch {
      // ignore storage errors
    }
  }, [a11y]);

  const [actLabel, setActLabel] = useState('');
  const [actKind, setActKind] = useState<'website' | 'desktop_app'>('website');
  const [actTarget, setActTarget] = useState('');
  const [actCmd, setActCmd] = useState('');
  const [actDesc, setActDesc] = useState('');

  const flashSaved = (msg: string) => {
    setSavedNotice(msg);
    setTimeout(() => setSavedNotice(null), 2200);
  };

  const handlePatch = async (patch: Partial<KarenSettings>) => {
    await onUpdateSettings(patch);
    flashSaved('Preferences saved to SQLite.');
  };

  const handleAddAction = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    if (!actLabel.trim() || !actTarget.trim()) {
      setActionError('Enter both a label and a URL or protocol target.');
      return;
    }
    if (actKind === 'website') {
      const check = validateApprovedUrl(actTarget);
      if (!check.valid) {
        setActionError(check.error ?? 'Invalid URL.');
        return;
      }
    }
    try {
      await onCreateAction({
        label: actLabel.trim(),
        kind: actKind,
        target: actTarget.trim(),
        commandHint: actCmd.trim(),
        description: actDesc.trim(),
      });
      setActLabel('');
      setActTarget('');
      setActCmd('');
      setActDesc('');
      flashSaved('Approved action added.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save action.');
    }
  };

  const handleDownloadWindowsSpec = () => {
    const content = [
      '# KAREN AI — Phase 1 Windows ARM64 Companion Setup Guide',
      '',
      'Target hardware: Dell Inspiron 14 · Windows 11 · Snapdragon X Plus (X1P-42-100) · 16 GB RAM · ARM64',
      '',
      '## 1. Verify Python ARM64 in Windows PowerShell',
      'python --version',
      'python -c "import platform; print(platform.machine(), platform.architecture())"',
      '# Expected: ARM64 (\'64bit\', \'WindowsPE\')',
      '',
      '## 2. Create project virtual environment',
      'mkdir KAREN && cd KAREN',
      'python -m venv .venv',
      '.venv\\Scripts\\Activate.ps1',
      'python -m pip install --upgrade pip',
      '',
      '## 3. Recommended Phase 1 modular layout',
      'KAREN/',
      '  main.py',
      '  config.py',
      '  requirements.txt',
      '  core/ (brain.py, conversation.py, memory.py, commands.py, assistant.py)',
      '  voice/ (wakeword.py, listen.py, speak.py)',
      '  interface/ (dashboard.py, chat.py, settings.py)',
      '  vision/ (mobile_camera.py)',
      '  organiser/ (tasks.py, reminders.py, notes.py)',
      '  integrations/ (ai_provider.py, system_info.py)',
      '  data/karen.db',
      '',
      '## 4. Environment variables (.env — never commit to Git)',
      'GEMINI_API_KEY=your_key_here',
      '',
      '## 5. Export your current SQLite records',
      'Use Settings > System & backup > Download SQLite JSON backup to migrate tasks, notes, reminders, and approved memories.',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'KAREN_Windows_ARM64_Setup.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: 'ai', label: 'AI configuration' },
    { id: 'cloud', label: 'Cloud & limits' },
    { id: 'actions', label: 'Approved actions' },
    { id: 'system', label: 'System & backup' },
    { id: 'roadmap', label: 'Roadmap interfaces' },
  ];

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="flex flex-col gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-[#C5A46D]">
            System Preferences
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#E6E8ED]">Settings</h1>
          <p className="mt-1 text-sm text-[#9299A5]">
            Configure AI behaviour, voice language, privacy permissions, cloud sync, and display accessibility.
          </p>
        </div>

        <div
          className="inline-flex flex-wrap self-start rounded-xl border border-[#E6E8ED]/10 bg-[#171B23]/80 p-1"
          role="tablist"
          aria-label="Settings sections"
        >
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'border border-[#C5A46D]/30 bg-[#C5A46D]/14 text-[#E6E8ED]'
                  : 'border border-transparent text-[#9299A5] hover:text-[#E6E8ED]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {savedNotice && (
        <div className="inline-flex items-center gap-2 self-start rounded-xl border border-[#C5A46D]/30 bg-[#171B23] px-3.5 py-2 text-xs text-[#D6BA88]">
          <Check className="h-3.5 w-3.5 text-[#C5A46D]" />
          <span>{savedNotice}</span>
        </div>
      )}

      {tab === 'ai' && (
        <section className="karen-glass space-y-6 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E8ED]/10 pb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Provider connection</h2>
              <p className="mt-0.5 text-xs text-[#9299A5]">
                Credentials are managed securely on the server via environment variables — never stored in the browser or Git.
              </p>
            </div>
            <span
              className={`text-sm font-medium ${
                status?.aiConfigured ? 'text-emerald-300' : 'text-[#D6BA88]'
              }`}
            >
              {status?.aiConfigured ? 'Server key detected' : 'Key not configured in Secrets'}
            </span>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <label htmlFor="ai-model-select" className="mb-1.5 block text-xs text-[#9299A5]">
                Model
              </label>
              <select
                id="ai-model-select"
                value={settings.model}
                onChange={(e) => handlePatch({ model: e.target.value as AllowedModel })}
                className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-3 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              >
                <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fast · Recommended for voice)</option>
                <option value="gemini-helium">gemini-helium (Deep reasoning · Auto-fallback on timeout)</option>
              </select>
            </div>

            <div>
              <label htmlFor="ai-thinking-select" className="mb-1.5 block text-xs text-[#9299A5]">
                Reasoning depth
              </label>
              <select
                id="ai-thinking-select"
                value={settings.thinkingLevel}
                onChange={(e) => handlePatch({ thinkingLevel: e.target.value as ThinkingLevel })}
                className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-3 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              >
                <option value="minimal">Minimal (lowest latency)</option>
                <option value="low">Low (snappy daily use)</option>
                <option value="medium">Medium (balanced)</option>
                <option value="high">High (deeper analysis)</option>
              </select>
            </div>

            <div>
              <label htmlFor="ai-style-select" className="mb-1.5 block text-xs text-[#9299A5]">
                Default response style
              </label>
              <select
                id="ai-style-select"
                value={settings.responseStyle}
                onChange={(e) =>
                  handlePatch({ responseStyle: e.target.value as KarenSettings['responseStyle'] })
                }
                className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-3 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              >
                <option value="concise">Concise (best for voice)</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed engineering depth</option>
              </select>
            </div>

            <div>
              <label htmlFor="settings-language-select" className="mb-1.5 block text-xs text-[#9299A5]">
                Voice &amp; speech language
              </label>
              <select
                id="settings-language-select"
                data-testid="settings-language-select"
                value={settings.sttLanguage}
                onChange={(e) => handlePatch({ sttLanguage: e.target.value })}
                className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-3 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              >
                {SUPPORTED_VOICE_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label} ({lang.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col justify-center gap-3 md:col-span-2">
              <div className="grid gap-3 md:grid-cols-2">
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-sm text-[#E6E8ED]">
                  <span>Live web search grounding</span>
                  <input
                    type="checkbox"
                    checked={settings.enableSearchGrounding}
                    onChange={(e) => handlePatch({ enableSearchGrounding: e.target.checked })}
                    className="h-4 w-4 accent-[#C5A46D]"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-sm text-[#E6E8ED]">
                  <span>Include approved memories in context</span>
                  <input
                    type="checkbox"
                    checked={settings.enableMemoryContext}
                    onChange={(e) => handlePatch({ enableMemoryContext: e.target.checked })}
                    className="h-4 w-4 accent-[#C5A46D]"
                  />
                </label>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="persona-note" className="mb-1.5 block text-xs text-[#9299A5]">
              Personality instruction
            </label>
            <textarea
              id="persona-note"
              rows={3}
              value={settings.assistantPersonaNote}
              onChange={(e) => onUpdateSettings({ assistantPersonaNote: e.target.value })}
              onBlur={() => flashSaved('Personality instruction saved.')}
              className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-3.5 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
            />
          </div>

          <div className="space-y-4 border-t border-[#E6E8ED]/10 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#E6E8ED]">
                  Proactive intelligence &amp; memory permissions
                </h3>
                <p className="mt-0.5 text-xs text-[#9299A5]">
                  Control each proactive capability independently. Privacy Shutdown always overrides every setting below.
                </p>
              </div>
              <div className="w-48">
                <label htmlFor="default-retention-select" className="sr-only">
                  Default memory retention
                </label>
                <select
                  id="default-retention-select"
                  value={settings.defaultMemoryRetention}
                  onChange={(e) =>
                    handlePatch({
                      defaultMemoryRetention: e.target.value as MemoryRetentionPolicy,
                    })
                  }
                  className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-2.5 py-1.5 text-xs text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
                >
                  <option value="permanent">Default retention: Permanent</option>
                  <option value="90d">Default retention: 90 days</option>
                  <option value="30d">Default retention: 30 days</option>
                  <option value="7d">Default retention: 7 days</option>
                  <option value="session">Default retention: Session</option>
                </select>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-xs text-[#E6E8ED]">
                <span>Proactive suggestions (master switch)</span>
                <input
                  type="checkbox"
                  checked={settings.proactiveSuggestionsEnabled}
                  onChange={(e) => handlePatch({ proactiveSuggestionsEnabled: e.target.checked })}
                  className="h-4 w-4 accent-[#C5A46D]"
                  data-testid="toggle-proactive-suggestions"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-xs text-[#E6E8ED]">
                <span>Proactive notifications</span>
                <input
                  type="checkbox"
                  checked={settings.proactiveNotificationsEnabled}
                  onChange={(e) => handlePatch({ proactiveNotificationsEnabled: e.target.checked })}
                  className="h-4 w-4 accent-[#C5A46D]"
                  data-testid="toggle-proactive-notifications"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-xs text-[#E6E8ED]">
                <span>Scheduled reminders assistance</span>
                <input
                  type="checkbox"
                  checked={settings.proactiveRemindersEnabled}
                  onChange={(e) => handlePatch({ proactiveRemindersEnabled: e.target.checked })}
                  className="h-4 w-4 accent-[#C5A46D]"
                  data-testid="toggle-proactive-reminders"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-xs text-[#E6E8ED]">
                <span>Project task assistance</span>
                <input
                  type="checkbox"
                  checked={settings.proactiveProjectAssistEnabled}
                  onChange={(e) => handlePatch({ proactiveProjectAssistEnabled: e.target.checked })}
                  className="h-4 w-4 accent-[#C5A46D]"
                  data-testid="toggle-proactive-project"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-xs text-[#E6E8ED] md:col-span-2">
                <span>Contextual memory retrieval during conversation</span>
                <input
                  type="checkbox"
                  checked={settings.proactiveMemoryRetrievalEnabled}
                  onChange={(e) =>
                    handlePatch({ proactiveMemoryRetrievalEnabled: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#C5A46D]"
                  data-testid="toggle-proactive-memory"
                />
              </label>
            </div>
          </div>

          <div className="space-y-4 border-t border-[#E6E8ED]/10 pt-5">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#E6E8ED]">
                Theme &amp; accessibility
              </h3>
              <p className="mt-0.5 text-xs text-[#9299A5]">
                Obsidian &amp; Champagne Gold dark theme is active. Display adjustments save locally on this device.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-xs text-[#E6E8ED]">
                <span>Larger text</span>
                <input
                  type="checkbox"
                  checked={a11y.largeText}
                  onChange={(e) => setA11y((prev) => ({ ...prev, largeText: e.target.checked }))}
                  className="h-4 w-4 accent-[#C5A46D]"
                  data-testid="toggle-a11y-large-text"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-xs text-[#E6E8ED]">
                <span>Higher contrast labels</span>
                <input
                  type="checkbox"
                  checked={a11y.highContrast}
                  onChange={(e) => setA11y((prev) => ({ ...prev, highContrast: e.target.checked }))}
                  className="h-4 w-4 accent-[#C5A46D]"
                  data-testid="toggle-a11y-high-contrast"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-3.5 py-2.5 text-xs text-[#E6E8ED]">
                <span>Reduce motion</span>
                <input
                  type="checkbox"
                  checked={a11y.reduceMotion}
                  onChange={(e) => setA11y((prev) => ({ ...prev, reduceMotion: e.target.checked }))}
                  className="h-4 w-4 accent-[#C5A46D]"
                  data-testid="toggle-a11y-reduce-motion"
                />
              </label>
            </div>
          </div>

          <div className="space-y-3 border-t border-[#E6E8ED]/10 pt-5">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#E6E8ED]">
                Voice, camera &amp; privacy controls
              </h3>
              <p className="mt-0.5 text-xs text-[#9299A5]">
                Microphone and camera only activate when you start them. No silent background capture occurs.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              {onNavigate && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('voice')}
                    className="rounded-xl border border-[#C5A46D]/30 bg-[#C5A46D]/10 px-3.5 py-2 text-xs font-medium text-[#D6BA88] hover:bg-[#C5A46D]/18"
                  >
                    Open voice preferences
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('hud')}
                    className="rounded-xl border border-[#E6E8ED]/12 bg-[#090B10]/80 px-3.5 py-2 text-xs font-medium text-[#E6E8ED] hover:border-[#C5A46D]/35"
                  >
                    Camera &amp; privacy shutdown
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setTab('cloud')}
                className="rounded-xl border border-[#E6E8ED]/12 bg-[#090B10]/80 px-3.5 py-2 text-xs font-medium text-[#E6E8ED] hover:border-[#C5A46D]/35"
              >
                Cloud sync &amp; usage caps
              </button>
            </div>
          </div>
        </section>
      )}

      {tab === 'cloud' && (
        <CloudSyncPanel
          settings={settings}
          memories={memories}
          notes={notes}
          conversations={conversations}
          isOnline={isOnline}
          onUpdateSettings={onUpdateSettings}
          onMergeCloudRecords={onMergeCloudRecords}
        />
      )}

      {tab === 'actions' && (
        <section className="space-y-6 rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6">
          <div>
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Approved websites & desktop apps</h2>
            <p className="mt-0.5 text-xs text-[#9299A5]">
              KAREN only prepares confirmation dialogs for items on this allowlist. Arbitrary shell commands and silent execution are disabled.
            </p>
          </div>

          <form onSubmit={handleAddAction} className="grid gap-3 border-b border-[#E6E8ED]/10 pb-6 md:grid-cols-12">
            <div className="md:col-span-3">
              <label htmlFor="act-label" className="mb-1 block text-xs text-[#9299A5]">
                Label
              </label>
              <input
                id="act-label"
                type="text"
                value={actLabel}
                onChange={(e) => setActLabel(e.target.value)}
                placeholder="e.g. Python Docs"
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="act-kind" className="mb-1 block text-xs text-[#9299A5]">
                Type
              </label>
              <select
                id="act-kind"
                value={actKind}
                onChange={(e) => setActKind(e.target.value as 'website' | 'desktop_app')}
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              >
                <option value="website">Website</option>
                <option value="desktop_app">Desktop app</option>
              </select>
            </div>
            <div className="md:col-span-3">
              <label htmlFor="act-target" className="mb-1 block text-xs text-[#9299A5]">
                {actKind === 'website' ? 'URL (https://)' : 'Protocol / Executable'}
              </label>
              <input
                id="act-target"
                type="text"
                value={actTarget}
                onChange={(e) => setActTarget(e.target.value)}
                placeholder={actKind === 'website' ? 'https://docs.python.org' : 'notepad://'}
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="act-cmd" className="mb-1 block text-xs text-[#9299A5]">
                CLI hint (optional)
              </label>
              <input
                id="act-cmd"
                type="text"
                value={actCmd}
                onChange={(e) => setActCmd(e.target.value)}
                placeholder="notepad.exe"
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              />
            </div>
            <div className="flex items-end md:col-span-2">
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-[#C5A46D] px-3 py-2 text-sm font-semibold text-[#090B10] hover:bg-[#D6BA88]"
              >
                <Plus className="h-4 w-4" />
                <span>Add</span>
              </button>
            </div>
            {actionError && (
              <p className="text-xs text-rose-300 md:col-span-12">{actionError}</p>
            )}
          </form>

          <ul className="divide-y divide-[#E6E8ED]/8">
            {actions.map((act) => (
              <li key={act.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  {act.kind === 'website' ? (
                    <ExternalLink className="h-4 w-4 shrink-0 text-[#C5A46D]" />
                  ) : (
                    <Terminal className="h-4 w-4 shrink-0 text-[#D6BA88]" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#E6E8ED]">{act.label}</p>
                    <p className="truncate font-mono text-xs text-[#9299A5]">
                      {act.target}
                      {act.commandHint ? ` · ${act.commandHint}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#9299A5]">
                    <input
                      type="checkbox"
                      checked={act.enabled}
                      onChange={(e) => onToggleAction(act.id, e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#C5A46D]"
                    />
                    <span>Enabled</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => onDeleteAction(act.id)}
                    aria-label={`Remove approved action '${act.label}'`}
                    className="rounded-md p-1.5 text-[#9299A5] hover:bg-[#1E232E] hover:text-rose-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'system' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6">
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Live runtime & target hardware</h2>
            <dl className="mt-4 grid gap-x-8 divide-y divide-[#E6E8ED]/8 text-sm md:grid-cols-2 md:divide-y-0">
              <div className="space-y-2.5">
                <div className="flex justify-between border-b border-[#E6E8ED]/10 py-2">
                  <dt className="text-[#9299A5]">Runtime OS</dt>
                  <dd className="font-mono text-xs text-[#E6E8ED]">
                    {telemetry ? `${telemetry.osType} (${telemetry.arch})` : '—'}
                  </dd>
                </div>
                <div className="flex justify-between border-b border-[#E6E8ED]/10 py-2">
                  <dt className="text-[#9299A5]">CPU cores</dt>
                  <dd className="font-mono text-xs tabular-nums text-[#E6E8ED]">
                    {telemetry?.cpuCores ?? '—'}
                  </dd>
                </div>
                <div className="flex justify-between border-b border-[#E6E8ED]/10 py-2">
                  <dt className="text-[#9299A5]">Host memory</dt>
                  <dd className="font-mono text-xs tabular-nums text-[#E6E8ED]">
                    {telemetry
                      ? `${telemetry.freeMemoryGb} GB free / ${telemetry.totalMemoryGb} GB`
                      : '—'}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-[#9299A5]">SQLite database</dt>
                  <dd className="font-mono text-xs tabular-nums text-[#E6E8ED]">
                    {telemetry ? `${telemetry.databasePath} (${telemetry.databaseSizeKb} KB)` : '—'}
                  </dd>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex justify-between border-b border-[#E6E8ED]/10 py-2">
                  <dt className="text-[#9299A5]">Target laptop</dt>
                  <dd className="text-xs text-[#E6E8ED]">Dell Inspiron 14</dd>
                </div>
                <div className="flex justify-between border-b border-[#E6E8ED]/10 py-2">
                  <dt className="text-[#9299A5]">Target processor</dt>
                  <dd className="text-xs text-[#E6E8ED]">Snapdragon X Plus X1P-42-100</dd>
                </div>
                <div className="flex justify-between border-b border-[#E6E8ED]/10 py-2">
                  <dt className="text-[#9299A5]">Target RAM / OS</dt>
                  <dd className="text-xs text-[#E6E8ED]">16 GB · Windows 11 ARM64</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-[#9299A5]">Server uptime</dt>
                  <dd className="font-mono text-xs tabular-nums text-[#E6E8ED]">
                    {telemetry ? formatUptime(telemetry.uptimeSeconds) : '—'}
                  </dd>
                </div>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6">
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Windows ARM64 compatibility notes</h2>
            <ul className="mt-4 divide-y divide-[#E6E8ED]/8 text-sm">
              {ARM64_COMPAT_NOTES.map((row) => (
                <li key={row.component} className="grid gap-1 py-3 sm:grid-cols-12 sm:gap-4">
                  <span className="font-medium text-[#E6E8ED] sm:col-span-4">{row.component}</span>
                  <span className="text-[#9299A5] sm:col-span-8">{row.note}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6 sm:flex-row sm:items-center">
            <div>
              <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Backup & data control</h2>
              <p className="mt-0.5 text-xs text-[#9299A5]">
                Export your entire local SQLite store or download the Windows ARM64 companion setup specification.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href="/api/export"
                download="karen-phase1-backup.json"
                className="inline-flex items-center gap-2 rounded-lg border border-[#E6E8ED]/14 px-3.5 py-2 text-xs font-medium text-[#E6E8ED] hover:bg-[#1E232E] whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export SQLite JSON</span>
              </a>
              <button
                type="button"
                onClick={handleDownloadWindowsSpec}
                className="inline-flex items-center gap-2 rounded-lg bg-[#C5A46D] px-3.5 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88] whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Windows ARM64 guide</span>
              </button>
              {!confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="rounded-lg border border-rose-500/30 px-3.5 py-2 text-xs font-medium text-rose-300 hover:bg-rose-950/40 whitespace-nowrap"
                >
                  Clear chats
                </button>
              ) : (
                <button
                  type="button"
                  onClick={async () => {
                    await onClearHistory();
                    setConfirmClear(false);
                    flashSaved('Conversation history cleared.');
                  }}
                  className="rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-400 whitespace-nowrap"
                >
                  Confirm clear
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      {tab === 'roadmap' && (
        <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6">
          <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Phased expansion architecture</h2>
          <p className="mt-1 text-xs text-[#9299A5]">
            Phase 1 builds real laptop capabilities first without fake stubs for future hardware. Clean modular boundaries prepare each subsequent phase.
          </p>

          <ul className="mt-5 divide-y divide-[#E6E8ED]/8 text-sm">
            {ROADMAP_PHASES.map((item) => (
              <li key={item.phase} className="flex items-center justify-between gap-4 py-3">
                <div className="flex min-w-0 items-baseline gap-4">
                  <span className="w-16 shrink-0 font-mono text-xs text-[#9299A5]">{item.phase}</span>
                  <span className="font-medium text-[#E6E8ED]">{item.title}</span>
                </div>
                <span
                  className={`shrink-0 text-xs ${
                    item.status === 'Active'
                      ? 'font-medium text-[#C5A46D]'
                      : item.status === 'Interface ready'
                        ? 'text-[#D6BA88]'
                        : 'text-[#9299A5]'
                  }`}
                >
                  {item.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
