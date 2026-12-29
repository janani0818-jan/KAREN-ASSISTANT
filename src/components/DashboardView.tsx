import { useState, type FormEvent, type RefObject } from 'react';
import {
  ArrowRight,
  Bell,
  Brain,
  CheckCircle2,
  Circle,
  ExternalLink,
  Eye,
  MessageSquare,
  Mic,
  MicOff,
  Square,
  Terminal,
} from 'lucide-react';
import { formatUptime, isReminderDue, sortTasks } from '../lib/karenLogic';
import type {
  ApprovedAction,
  AssistantActivity,
  NavSection,
  ReminderItem,
  ServerStatus,
  SystemTelemetry,
  TaskItem,
} from '../types';
import type { PendingActionDialog } from './ActionConfirmModal';
import { AudioWaveform, FrequencyBarGraph, KarenCore } from './KarenCore';

interface DashboardViewProps {
  activity: AssistantActivity;
  micLevel: number;
  frequencyDataRef: RefObject<Uint8Array | null>;
  listening: boolean;
  transcribing: boolean;
  wakeModeActive: boolean;
  speaking: boolean;
  interimTranscript: string;
  voiceError: string | null;
  status: ServerStatus | null;
  telemetry: SystemTelemetry | null;
  tasks: TaskItem[];
  reminders: ReminderItem[];
  actions: ApprovedAction[];
  onTogglePushToTalk: () => void;
  onStopSpeaking: () => void;
  onQuickPrompt: (prompt: string) => void;
  onToggleTask: (task: TaskItem) => void;
  onDismissReminder: (reminder: ReminderItem) => void;
  onNavigate: (section: NavSection) => void;
  onRequestAction: (dialog: PendingActionDialog) => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning.';
  if (hour < 17) return 'Good afternoon.';
  return 'Good evening.';
}

export function DashboardView({
  activity,
  micLevel,
  frequencyDataRef,
  listening,
  transcribing,
  wakeModeActive,
  speaking,
  interimTranscript,
  voiceError,
  status,
  telemetry,
  tasks,
  reminders,
  actions,
  onTogglePushToTalk,
  onStopSpeaking,
  onQuickPrompt,
  onToggleTask,
  onDismissReminder,
  onNavigate,
  onRequestAction,
}: DashboardViewProps) {
  const [command, setCommand] = useState('');

  const openTasks = sortTasks(tasks).filter((t) => !t.completed).slice(0, 4);
  const activeReminders = reminders.filter((r) => !r.dismissed).slice(0, 3);
  const enabledActions = actions.filter((a) => a.enabled).slice(0, 4);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = command.trim();
    if (!text) return;
    setCommand('');
    onQuickPrompt(text);
  };

  const quickPrompts = [
    'Summarize my open agenda',
    'What is today’s date and system status?',
    'Add a task to review Python ARM64 wheels',
  ];

  const priorityTone = (priority: TaskItem['priority']) => {
    if (priority === 'high') return 'text-[#C5A46D]';
    if (priority === 'medium') return 'text-[#E6E8ED]';
    return 'text-[#9299A5]';
  };

  const shortcuts: Array<{
    id: string;
    label: string;
    sub: string;
    icon: typeof Mic;
    onClick: () => void;
  }> = [
    {
      id: 'voice',
      label: 'Voice',
      sub: listening ? 'Listening' : 'Speak live',
      icon: Mic,
      onClick: () => onNavigate('voice'),
    },
    {
      id: 'vision',
      label: 'Vision',
      sub: 'Camera HUD',
      icon: Eye,
      onClick: () => onNavigate('hud'),
    },
    {
      id: 'memory',
      label: 'Memory',
      sub: `${status?.counts.memories ?? 0} saved`,
      icon: Brain,
      onClick: () => onNavigate('memory'),
    },
    {
      id: 'chat',
      label: 'Chat',
      sub: 'Live chat',
      icon: MessageSquare,
      onClick: () => onNavigate('conversation'),
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      {/* Luxury automotive primary cockpit */}
      <section className="grid items-stretch gap-6 lg:grid-cols-12">
        <div className="karen-glass flex flex-col justify-between rounded-2xl p-6 sm:p-8 lg:col-span-8">
          <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-center sm:gap-10">
            <div className="shrink-0">
              <KarenCore activity={activity} micLevel={micLevel} size="lg" />
            </div>

            <div className="flex min-w-0 flex-1 flex-col items-center text-center sm:items-start sm:text-left">
              <p className="text-[11px] font-medium tracking-[0.22em] text-[#C5A46D]">
                JANEX ROBOTICS · KAREN
              </p>
              <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#E6E8ED] sm:text-4xl">
                {getGreeting()}
              </h1>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-[#9299A5]">
                {status?.online
                  ? status.aiConfigured
                    ? 'Intelligence online and standing by. Speak, look, or ask anything.'
                    : 'Connected locally. Configure server AI credentials to enable cloud replies.'
                  : 'Checking connection to KAREN intelligence core.'}
              </p>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <button
                  type="button"
                  onClick={onTogglePushToTalk}
                  disabled={transcribing}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold whitespace-nowrap disabled:opacity-60 ${
                    listening
                      ? 'karen-btn-gold'
                      : 'border border-[#C5A46D]/45 bg-[#C5A46D]/12 text-[#E6E8ED] transition-colors hover:bg-[#C5A46D]/22'
                  }`}
                >
                  {listening ? <MicOff className="h-4 w-4 text-[#090B10]" /> : <Mic className="h-4 w-4 text-[#C5A46D]" />}
                  <span>
                    {transcribing
                      ? 'Transcribing...'
                      : wakeModeActive
                        ? 'Wake listener active'
                        : listening
                          ? 'Stop listening'
                          : 'Activate voice'}
                  </span>
                </button>

                {speaking && (
                  <button
                    type="button"
                    onClick={onStopSpeaking}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#E6E8ED]/15 bg-[#090B10]/60 px-4 py-2.5 text-sm font-medium text-[#E6E8ED] transition-colors hover:border-[#C5A46D]/45 whitespace-nowrap"
                  >
                    <Square className="h-3.5 w-3.5 fill-current text-[#C5A46D]" />
                    <span>Interrupt</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onNavigate('conversation')}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-medium text-[#9299A5] transition-colors hover:text-[#E6E8ED] whitespace-nowrap"
                >
                  <span>Open chat</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Refined Shortcut Row (Voice, Vision, Memory, Chat) */}
          <div className="mt-7 grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
            {shortcuts.map(({ id, label, sub, icon: Icon, onClick }) => (
              <button
                key={id}
                type="button"
                onClick={onClick}
                className="group flex min-h-16 items-center gap-2.5 rounded-xl border border-[#E6E8ED]/8 bg-[#090B10]/45 px-3 py-3 text-left transition-all duration-150 hover:border-[#C5A46D]/35 hover:bg-[#171B23] sm:gap-3 sm:px-3.5"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#171B23] text-[#C5A46D] transition-colors group-hover:bg-[#C5A46D]/15 sm:h-9 sm:w-9">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-[#E6E8ED]">{label}</span>
                  <span className="block whitespace-nowrap text-[11px] text-[#9299A5]">{sub}</span>
                </span>
              </button>
            ))}
          </div>

          {/* Live Waveform & Quick Prompt Bar */}
          <div className="mt-6 border-t border-[#E6E8ED]/8 pt-5">
            <div className="mb-3">
              <AudioWaveform
                activity={activity}
                micLevel={micLevel}
                frequencyDataRef={frequencyDataRef}
                height={42}
              />
              {(interimTranscript || voiceError) && (
                <p
                  className={`mt-2 text-xs ${
                    voiceError ? 'text-[#E57373]' : 'text-[#C5A46D]'
                  }`}
                >
                  {voiceError || interimTranscript}
                </p>
              )}
            </div>

            <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
              <label htmlFor="dashboard-command-input" className="sr-only">
                Ask KAREN
              </label>
              <input
                id="dashboard-command-input"
                type="text"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Ask KAREN anything or capture a task..."
                className="min-w-0 flex-1 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/80 px-4 py-3 text-sm text-[#E6E8ED] placeholder:text-[#9299A5]/70 transition-colors focus:border-[#C5A46D]/55 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!command.trim()}
                className="karen-btn-gold inline-flex min-h-11 items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
              >
                <span>Send</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#9299A5]">
              <span>Try:</span>
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => onQuickPrompt(prompt)}
                  className="text-left text-[#E6E8ED]/80 underline decoration-[#E6E8ED]/18 underline-offset-4 transition-colors hover:text-[#C5A46D] hover:decoration-[#C5A46D]/50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Subtle System Status Column */}
        <aside className="karen-glass flex flex-col justify-between rounded-2xl p-6 lg:col-span-4">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#E6E8ED]">System status</h2>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="text-xs font-medium text-[#C5A46D] transition-colors hover:text-[#D6BA88] whitespace-nowrap"
              >
                Configure
              </button>
            </div>

            <dl className="mt-5 divide-y divide-[#E6E8ED]/7 text-sm">
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#9299A5]">AI connection</dt>
                <dd
                  className={
                    status?.aiConfigured
                      ? 'font-medium text-emerald-300'
                      : 'font-medium text-[#C5A46D]'
                  }
                >
                  {status ? (status.aiConfigured ? 'Online' : 'Key needed') : 'Checking...'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#9299A5]">Active model</dt>
                <dd className="font-mono text-xs text-[#E6E8ED]">{status?.activeModel ?? '—'}</dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#9299A5]">Memory store</dt>
                <dd className="font-mono text-xs tabular-nums text-[#E6E8ED]">
                  {status?.counts.memories ?? 0} saved · {telemetry?.databaseSizeKb ?? 0} KB
                </dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#9299A5]">Host memory</dt>
                <dd className="font-mono text-xs tabular-nums text-[#E6E8ED]">
                  {telemetry ? `${telemetry.usedMemoryPercent}% of ${telemetry.totalMemoryGb} GB` : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#9299A5]">Uptime</dt>
                <dd className="font-mono text-xs tabular-nums text-[#E6E8ED]">
                  {telemetry ? formatUptime(telemetry.uptimeSeconds) : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="text-[#9299A5]">Companion profile</dt>
                <dd className="text-right text-xs text-[#E6E8ED]/85">Android &amp; Win ARM64</dd>
              </div>
            </dl>
          </div>

          <div className="mt-5 border-t border-[#E6E8ED]/8 pt-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="text-[#9299A5]">Acoustic signal</span>
              <span className="font-mono text-[11px] text-[#C5A46D]">
                {activity === 'listening'
                  ? 'Live mic'
                  : activity === 'speaking'
                    ? 'Voice output'
                    : activity === 'thinking'
                      ? 'Processing'
                      : activity === 'error'
                        ? 'Alert'
                        : 'Standby'}
              </span>
            </div>
            <FrequencyBarGraph
              activity={activity}
              micLevel={micLevel}
              frequencyDataRef={frequencyDataRef}
              variant="compact"
              height={34}
              barCount={28}
              testId="status-frequency-graph"
            />
          </div>

          <div className="mt-5 border-t border-[#E6E8ED]/8 pt-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div>
                <p className="font-mono text-xl font-semibold tabular-nums text-[#E6E8ED]">
                  {status?.counts.openTasks ?? openTasks.length}
                </p>
                <p className="mt-0.5 text-[11px] text-[#9299A5]">Open tasks</p>
              </div>
              <div>
                <p className="font-mono text-xl font-semibold tabular-nums text-[#E6E8ED]">
                  {status?.counts.activeReminders ?? activeReminders.length}
                </p>
                <p className="mt-0.5 text-[11px] text-[#9299A5]">Reminders</p>
              </div>
              <div>
                <p className="font-mono text-xl font-semibold tabular-nums text-[#E6E8ED]">
                  {status?.counts.notes ?? 0}
                </p>
                <p className="mt-0.5 text-[11px] text-[#9299A5]">Notes</p>
              </div>
            </div>
          </div>
        </aside>
      </section>

      {/* Secondary row: Agenda, Reminders, Approved Actions */}
      <section className="grid gap-6 lg:grid-cols-3">
        {/* Tasks Snapshot */}
        <div className="karen-glass rounded-2xl p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Today’s tasks</h2>
            <button
              type="button"
              onClick={() => onNavigate('organiser')}
              className="text-xs font-medium text-[#C5A46D] hover:text-[#D6BA88] whitespace-nowrap"
            >
              Manage all
            </button>
          </div>

          {openTasks.length === 0 ? (
            <p className="mt-4 text-sm text-[#9299A5]">
              All caught up. Add a task in Organiser or ask KAREN by voice.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[#E6E8ED]/7">
              {openTasks.map((task) => (
                <li key={task.id} className="flex items-start gap-3 py-3 first:pt-1 last:pb-0">
                  <button
                    type="button"
                    onClick={() => onToggleTask(task)}
                    aria-label={`Complete task '${task.title}'`}
                    className="mt-0.5 text-[#9299A5] transition-colors hover:text-[#C5A46D]"
                  >
                    {task.completed ? (
                      <CheckCircle2 className="h-4 w-4 text-[#C5A46D]" />
                    ) : (
                      <Circle className="h-4 w-4" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#E6E8ED]">{task.title}</p>
                    <p className="mt-0.5 text-xs text-[#9299A5]">
                      <span className={priorityTone(task.priority)}>
                        {task.priority[0].toUpperCase() + task.priority.slice(1)} priority
                      </span>
                      {task.dueDate ? ` · Due ${task.dueDate}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Reminders Snapshot */}
        <div className="karen-glass rounded-2xl p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Upcoming reminders</h2>
            <button
              type="button"
              onClick={() => onNavigate('organiser')}
              className="text-xs font-medium text-[#C5A46D] hover:text-[#D6BA88] whitespace-nowrap"
            >
              View agenda
            </button>
          </div>

          {activeReminders.length === 0 ? (
            <p className="mt-4 text-sm text-[#9299A5]">
              No active reminders scheduled. Create one in Organiser or by voice.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[#E6E8ED]/7">
              {activeReminders.map((rem) => {
                const due = isReminderDue(rem);
                const when = new Date(rem.remindAt).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                });
                return (
                  <li key={rem.id} className="flex items-start justify-between gap-3 py-3 first:pt-1 last:pb-0">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Bell
                        className={`mt-0.5 h-4 w-4 shrink-0 ${due ? 'text-[#C5A46D]' : 'text-[#9299A5]'}`}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#E6E8ED]">{rem.title}</p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-[#9299A5]">
                          {due ? 'Due now · ' : ''}
                          {when}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDismissReminder(rem)}
                      className="shrink-0 text-xs text-[#9299A5] transition-colors hover:text-[#E6E8ED]"
                    >
                      Dismiss
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Approved Quick Actions */}
        <div className="karen-glass rounded-2xl p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Approved actions</h2>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs font-medium text-[#C5A46D] hover:text-[#D6BA88] whitespace-nowrap"
            >
              Allowlist
            </button>
          </div>

          <ul className="mt-4 divide-y divide-[#E6E8ED]/7">
            {enabledActions.map((act) => (
              <li key={act.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-0">
                <div className="flex min-w-0 items-center gap-2.5">
                  {act.kind === 'website' ? (
                    <ExternalLink className="h-4 w-4 shrink-0 text-[#9299A5]" />
                  ) : (
                    <Terminal className="h-4 w-4 shrink-0 text-[#9299A5]" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#E6E8ED]">{act.label}</p>
                    <p className="truncate text-xs text-[#9299A5]">
                      {act.kind === 'website' ? 'Website' : 'Desktop command'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Open ${act.label}`}
                  onClick={() =>
                    onRequestAction({
                      label: act.label,
                      kind: act.kind,
                      target: act.target,
                      commandHint: act.commandHint || undefined,
                      reason: act.description || undefined,
                    })
                  }
                  className="shrink-0 rounded-lg border border-[#E6E8ED]/12 px-3 py-1.5 text-xs font-medium text-[#E6E8ED] transition-colors hover:border-[#C5A46D]/45 hover:text-[#C5A46D]"
                >
                  Open
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
