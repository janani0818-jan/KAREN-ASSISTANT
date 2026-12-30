import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Brain,
  Check,
  ExternalLink,
  MessageSquarePlus,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Square,
  Terminal,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  ActionProposal,
  AssistantActivity,
  ChatMessage,
  Conversation,
  MemoryProposal,
  ProactiveSuggestion,
} from '../types';
import type { PendingActionDialog } from './ActionConfirmModal';
import { KarenCore } from './KarenCore';
import { MarkdownLite } from './MarkdownLite';

interface ConversationViewProps {
  conversations: Conversation[];
  activeConversationId: string | null;
  messages: ChatMessage[];
  streamingText: string;
  activeTools: string[];
  activity: AssistantActivity;
  micLevel: number;
  listening: boolean;
  transcribing: boolean;
  speaking: boolean;
  interimTranscript: string;
  voiceError: string | null;
  isSending: boolean;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  onSendMessage: (text: string) => void;
  onStopGeneration: () => void;
  onToggleMic: () => void;
  onSpeakText: (text: string) => void;
  onStopSpeaking: () => void;
  onResolveMemoryProposal: (messageId: string, proposal: MemoryProposal, approved: boolean) => void;
  onResolveActionProposal: (messageId: string, proposal: ActionProposal, confirm: boolean) => void;
  onRequestAction: (dialog: PendingActionDialog) => void;
  onResetContext?: () => void;
  proactiveSuggestions?: ProactiveSuggestion[];
  onDismissSuggestion?: (id: string) => void;
  contextResetNotice?: string | null;
}

const TOOL_LABELS: Record<string, string> = {
  get_current_datetime: 'Checked date & time',
  get_system_info: 'Inspected system status',
  list_agenda: 'Reviewed agenda',
  create_task: 'Created task',
  create_reminder: 'Created reminder',
  create_note: 'Saved note',
  propose_memory: 'Proposed memory for approval',
  request_open_approved_action: 'Prepared action confirmation',
  offline_local_assistant: 'Answered from this device’s offline cache',
};

export function ConversationView({
  conversations,
  activeConversationId,
  messages,
  streamingText,
  activeTools,
  activity,
  micLevel,
  listening,
  transcribing,
  speaking,
  interimTranscript,
  voiceError,
  isSending,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onSendMessage,
  onStopGeneration,
  onToggleMic,
  onSpeakText,
  onStopSpeaking,
  onResolveMemoryProposal,
  onResolveActionProposal,
  onRequestAction,
  onResetContext,
  proactiveSuggestions = [],
  onDismissSuggestion,
  contextResetNotice = null,
}: ConversationViewProps) {
  const [draft, setDraft] = useState('');
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, streamingText, isSending]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || isSending) return;
    setDraft('');
    onSendMessage(text);
  };

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-5 lg:h-[calc(100vh-7.25rem)] lg:min-h-[540px] lg:grid-cols-12">
      {/* Threads Sidebar */}
      <aside className="min-w-0 flex max-h-[240px] min-h-0 flex-col rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] lg:col-span-3 lg:max-h-none">
        <div className="flex items-center justify-between border-b border-[#E6E8ED]/10 px-4 py-3.5">
          <h2 className="font-display text-sm font-semibold text-[#E6E8ED]">Conversations</h2>
          <button
            type="button"
            onClick={onNewConversation}
            aria-label="Start new conversation"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#C5A46D] transition-colors hover:bg-[#C5A46D]/10"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>New</span>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {conversations.length === 0 ? (
            <p className="px-2 py-4 text-xs text-[#9299A5]">
              No saved threads yet. Send a message to begin.
            </p>
          ) : (
            <ul className="space-y-1">
              {conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                return (
                  <li key={conv.id} className="group flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onSelectConversation(conv.id)}
                      className={`min-w-0 flex-1 rounded-lg px-3 py-2 text-left transition-colors ${
                        isActive
                          ? 'bg-[#C5A46D]/12 text-[#E6E8ED]'
                          : 'text-[#9299A5] hover:bg-[#1E232E]/60 hover:text-[#E6E8ED]'
                      }`}
                    >
                      <p className="truncate text-sm font-medium">{conv.title}</p>
                      <p className="mt-0.5 text-[11px] text-[#9299A5] tabular-nums">
                        {new Date(conv.updatedAt).toLocaleDateString([], {
                          month: 'short',
                          day: 'numeric',
                        })}
                        {typeof conv.messageCount === 'number'
                          ? ` · ${conv.messageCount} msgs`
                          : ''}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteConversation(conv.id)}
                      aria-label={`Delete conversation '${conv.title}'`}
                      className="rounded-md p-1.5 text-[#9299A5] opacity-70 transition-colors hover:bg-[#1E232E] hover:text-rose-300 hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Main Message Stream */}
      <section className="min-w-0 flex min-h-[420px] flex-col rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] lg:col-span-9 lg:min-h-0">
        {activeConversationId && onResetContext && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E8ED]/10 px-4 py-2 text-[11px] text-[#9299A5]">
            <span className="truncate">
              {contextResetNotice || 'Conversation context stays isolated to this thread.'}
            </span>
            <button
              type="button"
              onClick={onResetContext}
              className="inline-flex items-center gap-1 rounded-md border border-[#E6E8ED]/14 px-2 py-1 text-[11px] text-[#C9CED8] hover:border-[#C5A46D]/50 hover:text-[#D6BA88] whitespace-nowrap"
              data-testid="reset-context-btn"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset context</span>
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-4 sm:px-5 sm:py-5">
          {messages.length === 0 && !isSending ? (
            <div className="flex h-full flex-col items-center justify-center py-10 text-center">
              <KarenCore activity={activity} micLevel={micLevel} size="sm" />
              <h3 className="mt-4 font-display text-xl font-semibold text-[#E6E8ED]">
                Start a conversation with KAREN
              </h3>
              <p className="mt-1.5 max-w-md text-sm text-[#9299A5]">
                Ask technical questions, manage tasks and notes, request live web lookups, or speak directly using push-to-talk.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <article
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-[#9299A5]">
                      <span className="font-medium text-[#9299A5]">
                        {isUser ? 'You' : 'KAREN'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    {msg.error ? (
                      <div className="flex w-full max-w-2xl items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                        <span className="min-w-0 break-words">{msg.error}</span>
                      </div>
                    ) : isUser ? (
                      <div className="max-w-full rounded-xl bg-[#C5A46D]/14 px-4 py-3 text-[14px] leading-relaxed text-[#E6E8ED] ring-1 ring-inset ring-[#C5A46D]/20 break-words sm:max-w-2xl">
                        {msg.content}
                      </div>
                    ) : (
                      <div className="w-full max-w-2xl space-y-3 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/70 px-4 py-3.5 break-words">
                        {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                          <p className="text-[11px] text-[#C5A46D]/85">
                            {msg.toolsUsed.map((t) => TOOL_LABELS[t] ?? t).join(' · ')}
                          </p>
                        )}

                        <MarkdownLite content={msg.content} />

                        {/* Inline memory approval proposals */}
                        {msg.memoryProposals?.map((prop) => (
                          <div
                            key={prop.id}
                            className="border-t border-[#E6E8ED]/10 pt-3 text-xs"
                          >
                            <div className="flex items-start gap-2">
                              <Brain className="mt-0.5 h-4 w-4 shrink-0 text-[#C5A46D]" />
                              <div className="min-w-0 flex-1">
                                <p className="font-medium text-[#E6E8ED]">
                                  Save to memory? · {prop.category}
                                </p>
                                <p className="mt-0.5 text-[#C9CED8]">{prop.content}</p>
                                {prop.status === 'pending' ? (
                                  <div className="mt-2.5 flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => onResolveMemoryProposal(msg.id, prop, true)}
                                      className="inline-flex items-center gap-1 rounded-md bg-[#C5A46D] px-3 py-1 font-semibold text-[#090B10] hover:bg-[#D6BA88]"
                                    >
                                      <Check className="h-3 w-3" />
                                      <span>Approve</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onResolveMemoryProposal(msg.id, prop, false)}
                                      className="inline-flex items-center gap-1 rounded-md border border-[#E6E8ED]/14 px-3 py-1 text-[#C9CED8] hover:bg-[#1E232E]"
                                    >
                                      <X className="h-3 w-3" />
                                      <span>Dismiss</span>
                                    </button>
                                  </div>
                                ) : (
                                  <p className="mt-1.5 text-[#9299A5]">
                                    {prop.status === 'approved'
                                      ? 'Approved and saved to SQLite memory.'
                                      : 'Dismissed — not saved.'}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}

                        {/* Inline approved action confirmation proposals */}
                        {msg.actionProposals?.map((prop) => (
                          <div
                            key={prop.id}
                            className="border-t border-[#E6E8ED]/10 pt-3 text-xs"
                          >
                            <div className="flex items-start gap-2">
                              {prop.kind === 'website' ? (
                                <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-[#D6BA88]" />
                              ) : (
                                <Terminal className="mt-0.5 h-4 w-4 shrink-0 text-[#D6BA88]" />
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="font-medium text-[#E6E8ED]">
                                  Confirmation required: Open {prop.label}
                                </p>
                                <p className="mt-0.5 font-mono text-[11px] text-[#9299A5]">
                                  {prop.commandHint || prop.target}
                                </p>
                                {prop.status === 'pending' ? (
                                  <div className="mt-2.5 flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onRequestAction({
                                          label: prop.label,
                                          kind: prop.kind,
                                          target: prop.target,
                                          commandHint: prop.commandHint,
                                          reason: prop.reason,
                                          onConfirm: () =>
                                            onResolveActionProposal(msg.id, prop, true),
                                          onCancel: () =>
                                            onResolveActionProposal(msg.id, prop, false),
                                        })
                                      }
                                      className="rounded-md bg-[#C5A46D] px-3 py-1 font-semibold text-[#090B10] hover:bg-[#D6BA88]"
                                    >
                                      Review & open
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onResolveActionProposal(msg.id, prop, false)}
                                      className="rounded-md border border-[#E6E8ED]/14 px-3 py-1 text-[#C9CED8] hover:bg-[#1E232E]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <p className="mt-1.5 text-[#9299A5]">
                                    {prop.status === 'confirmed' ? 'Confirmed by user.' : 'Cancelled.'}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}

                        {/* Citations */}
                        {msg.citations && msg.citations.length > 0 && (
                          <div className="border-t border-[#E6E8ED]/10 pt-2.5 text-xs">
                            <p className="mb-1 text-[#9299A5]">Sources</p>
                            <div className="flex flex-wrap gap-x-4 gap-y-1">
                              {msg.citations.map((cite, idx) => (
                                <a
                                  key={cite.url}
                                  href={cite.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#C5A46D] hover:text-[#D6BA88] hover:underline"
                                >
                                  {cite.title || `Source ${idx + 1}`}
                                </a>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="flex items-center gap-3 pt-1">
                          <button
                            type="button"
                            onClick={() => (speaking ? onStopSpeaking() : onSpeakText(msg.content))}
                            className="inline-flex items-center gap-1.5 text-[11px] text-[#9299A5] transition-colors hover:text-[#C5A46D]"
                          >
                            {speaking ? (
                              <>
                                <Square className="h-3 w-3 fill-current" />
                                <span>Stop audio</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="h-3.5 w-3.5" />
                                <span>Speak reply</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}

              {isSending && (
                <article className="flex flex-col items-start">
                  <div className="mb-1 text-[11px] font-medium text-[#C5A46D]">
                    KAREN · {activeTools.length > 0 ? activeTools.map((t) => TOOL_LABELS[t] ?? t).join(', ') : 'Thinking...'}
                  </div>
                  <div className="max-w-2xl rounded-xl border border-[#E6E8ED]/10 bg-[#090B10]/70 px-4 py-3.5">
                    {streamingText ? (
                      <MarkdownLite content={streamingText} />
                    ) : (
                      <p className="text-sm text-[#9299A5]">Generating response...</p>
                    )}
                  </div>
                </article>
              )}

              <div ref={scrollEndRef} />
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="border-t border-[#E6E8ED]/10 px-4 py-3.5">
          {proactiveSuggestions.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2" data-testid="proactive-suggestions-strip">
              {proactiveSuggestions.slice(0, 2).map((s) => (
                <div
                  key={s.id}
                  className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-[#C5A46D]/25 bg-[#171B23]/20 px-2.5 py-1.5 text-[11px] text-[#E6E8ED]"
                >
                  <button
                    type="button"
                    onClick={() => setDraft(`Help me with: ${s.title}`)}
                    className="min-w-0 truncate text-left hover:text-[#D6BA88]"
                    title={s.body}
                  >
                    {s.title}
                  </button>
                  {onDismissSuggestion && (
                    <button
                      type="button"
                      onClick={() => onDismissSuggestion(s.id)}
                      aria-label={`Dismiss suggestion '${s.title}'`}
                      className="shrink-0 text-[#9299A5] hover:text-[#E6E8ED]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {(interimTranscript || voiceError) && (
            <p className={`mb-2 text-xs ${voiceError ? 'text-rose-300' : 'text-[#C5A46D]'}`}>
              {voiceError || interimTranscript}
            </p>
          )}
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleMic}
              disabled={transcribing}
              aria-label={
                transcribing
                  ? 'Transcribing audio'
                  : listening
                    ? 'Stop voice listening'
                    : 'Start voice input'
              }
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors disabled:opacity-60 ${
                listening
                  ? 'border-[#C5A46D] bg-[#C5A46D] text-[#090B10]'
                  : 'border-[#E6E8ED]/14 bg-[#090B10] text-[#C9CED8] hover:border-[#C5A46D]/50 hover:text-[#C5A46D]'
              }`}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>

            <label htmlFor="conversation-message-input" className="sr-only">
              Message KAREN
            </label>
            <input
              id="conversation-message-input"
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message KAREN..."
              className="min-w-0 flex-1 rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-4 py-2.5 text-sm text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D]/70 focus:outline-none"
            />

            {isSending ? (
              <button
                type="button"
                onClick={onStopGeneration}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 px-4 text-sm font-medium text-[#E6E8ED] hover:bg-[#1E232E] whitespace-nowrap"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!draft.trim()}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#C5A46D] px-4 text-sm font-semibold text-[#090B10] transition-colors hover:bg-[#D6BA88] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            )}
          </form>
        </div>
      </section>
    </div>
  );
}
