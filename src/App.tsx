import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Brain,
  CalendarCheck2,
  Eye,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Mic,
  MicOff,
  ScanEye,
  Settings,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { ActionConfirmModal, type PendingActionDialog } from './components/ActionConfirmModal';
import { ConversationView } from './components/ConversationView';
import { DashboardView } from './components/DashboardView';
import { FrequencyBarGraph } from './components/KarenCore';
import { MemoryView } from './components/MemoryView';
import { MobileHudView } from './components/MobileHudView';
import { OrganiserView } from './components/OrganiserView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SettingsView } from './components/SettingsView';
import { VisionView } from './components/VisionView';
import { VoiceSettingsView } from './components/VoiceSettingsView';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useVoiceEngine } from './hooks/useVoiceEngine';
import { api, streamChat } from './lib/api';
import type { CloudPullResult } from './lib/cloudSync';
import type { VisualContextSnapshot } from './lib/contextManager';
import { formatUserFriendlyError, isAbortError } from './lib/errorMessages';
import { extractSpeakableSentence, isReminderDue } from './lib/karenLogic';
import { loadOfflineArchive, saveOfflineArchive } from './lib/offlineCache';
import { generateOfflineAssistantReply, isNetworkUnavailableError } from './lib/offlineAssistant';
import { parseVoiceCommand32C } from './lib/voiceLogic';
import type {
  ActionProposal,
  ApprovedAction,
  AssistantActivity,
  ChatMessage,
  Conversation,
  KarenSettings,
  MemoryCategory,
  MemoryItem,
  MemoryProposal,
  MemoryRetentionPolicy,
  NavSection,
  NoteItem,
  Priority,
  ProactiveSuggestion,
  ReminderItem,
  ServerStatus,
  SystemTelemetry,
  TaskItem,
} from './types';

const FALLBACK_SETTINGS: KarenSettings = {
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'low',
  responseStyle: 'concise',
  enableSearchGrounding: false,
  enableMemoryContext: true,
  assistantPersonaNote:
    'Lead with the exact answer, reason analytically, keep spoken replies crisp and natural, and expand in depth when requested.',
  voiceName: '',
  neuralVoice: 'Kore',
  useNeuralTts: true,
  voiceRate: 1.02,
  voicePitch: 1.0,
  autoSpeak: true,
  autoSendOnSilence: true,
  sttLanguage: 'en-US',
  wakeWordEnabled: false,
  wakePhrase: 'hey karen',
  confirmActions: true,
  cameraUrl: '',
  cameraTimeoutMs: 5000,
  visionModel: 'gemini-3.5-flash-lite',
  visionIntervalSec: 8,
  visionAutoSpeak: true,
  hudServerUrl: '',
  hudIntervalSec: 4,
  hudHideSensitiveNotifications: true,
  activeContextProfile: 'default',
  lowBandwidthMode: false,
  dailyRequestLimit: 250,
  dailySpendLimitUsd: 1.0,
  memorySyncEnabled: true,
  defaultMemoryRetention: 'permanent',
  proactiveSuggestionsEnabled: true,
  proactiveNotificationsEnabled: false,
  proactiveRemindersEnabled: true,
  proactiveProjectAssistEnabled: true,
  proactiveMemoryRetrievalEnabled: true,
};

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'conversation', label: 'Conversation', icon: MessageSquare },
  { id: 'vision', label: 'Vision', icon: Eye },
  { id: 'hud', label: 'Mobile HUD', icon: ScanEye },
  { id: 'organiser', label: 'Organiser', icon: CalendarCheck2 },
  { id: 'memory', label: 'Memory', icon: Brain },
  { id: 'voice', label: 'Voice', icon: Volume2 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const MOBILE_NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'conversation', label: 'Chat', icon: MessageSquare },
  { id: 'hud', label: 'HUD', icon: ScanEye },
  { id: 'vision', label: 'Vision', icon: Eye },
  { id: 'memory', label: 'Memory', icon: Brain },
];

function createOfflineConversation(): Conversation {
  const now = new Date().toISOString();
  return {
    id: `offline_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    title: 'Offline session',
    createdAt: now,
    updatedAt: now,
    messageCount: 0,
  };
}

export default function App() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [settings, setSettings] = useState<KarenSettings>(FALLBACK_SETTINGS);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [organizerDataLoaded, setOrganizerDataLoaded] = useState(false);
  const [actions, setActions] = useState<ApprovedAction[]>([]);

  const [isSending, setIsSending] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [activeTools, setActiveTools] = useState<string[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);

  const isOnline = useOnlineStatus();
  const [confirmDialog, setConfirmDialog] = useState<PendingActionDialog | null>(null);
  const [clock, setClock] = useState(() => new Date());
  const [visionVoiceQuestion, setVisionVoiceQuestion] = useState<{ id: number; text: string } | null>(null);
  const [hudVoiceCommand, setHudVoiceCommand] = useState<{ id: number; text: string } | null>(null);
  const [privacyLocked, setPrivacyLocked] = useState(false);
  const [lastVisualContext, setLastVisualContext] = useState<VisualContextSnapshot | null>(null);
  const [proactiveSuggestions, setProactiveSuggestions] = useState<ProactiveSuggestion[]>([]);
  const [dismissedSuggestionIds, setDismissedSuggestionIds] = useState<Set<string>>(() => new Set());
  const [contextResetNotice, setContextResetNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const activeConvRef = useRef<string | null>(null);
  const offlineMessagesRef = useRef(new Map<string, ChatMessage[]>());
  const offlineConversationsRef = useRef(new Map<string, Conversation>());
  const sectionRef = useRef<NavSection>('dashboard');
  const privacyLockedRef = useRef(false);

  useEffect(() => {
    privacyLockedRef.current = privacyLocked;
    if (privacyLocked) {
      setLastVisualContext(null);
      setProactiveSuggestions([]);
    }
  }, [privacyLocked]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('karen_a11y_prefs_v1');
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        largeText?: boolean;
        highContrast?: boolean;
        reduceMotion?: boolean;
      };
      const root = document.documentElement.classList;
      root.toggle('karen-text-large', Boolean(parsed.largeText));
      root.toggle('karen-high-contrast', Boolean(parsed.highContrast));
      root.toggle('karen-reduced-motion', Boolean(parsed.reduceMotion));
    } catch {
      // Ignore malformed local preference storage
    }
  }, []);

  useEffect(() => {
    activeConvRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    sectionRef.current = section;
  }, [section]);

  const refreshStatusAndTelemetry = useCallback(async () => {
    try {
      const [s, t] = await Promise.all([api.getStatus(), api.getSystem()]);
      setStatus(s);
      setTelemetry(t);
    } catch {
      setStatus((prev) => (prev ? { ...prev, online: false } : null));
    }
  }, []);

  const refreshOrganiser = useCallback(async () => {
    try {
      const [tsk, rem, nts] = await Promise.all([
        api.listTasks(),
        api.listReminders(),
        api.listNotes(),
      ]);
      setTasks(tsk);
      setReminders(rem);
      setNotes(nts);
      refreshStatusAndTelemetry();
    } catch {
      // ignore transient error
    }
  }, [refreshStatusAndTelemetry]);

  const refreshAllData = useCallback(async () => {
    try {
      const [s, t, cfg, convs, mems, tsk, rem, nts, acts, hudCfg] = await Promise.all([
        api.getStatus(),
        api.getSystem(),
        api.getSettings(),
        api.listConversations(),
        api.listMemories(),
        api.listTasks(),
        api.listReminders(),
        api.listNotes(),
        api.listActions(),
        api.getHudConfig().catch(() => null),
      ]);
      setStatus(s);
      setTelemetry(t);
      setSettings(cfg);
      setConversations(convs);
      setMemories(mems);
      setTasks(tsk);
      setReminders(rem);
      setNotes(nts);
      setActions(acts);
      setOrganizerDataLoaded(true);
      if (hudCfg?.status) {
        setPrivacyLocked(Boolean(hudCfg.status.privacyLocked));
      }

      if (convs.length > 0 && !activeConvRef.current) {
        setActiveConversationId(convs[0].id);
        const msgs = await api.listMessages(convs[0].id);
        setMessages(msgs);
      }
    } catch (err) {
      const cached = loadOfflineArchive();
      if (cached) {
        setMemories(cached.memories);
        setNotes(cached.notes);
        setTasks(cached.tasks);
        setReminders(cached.reminders);
        setConversations(cached.conversations);
        setOrganizerDataLoaded(true);
        setLastError('Offline mode: showing cached tasks, reminders, notes, and approved memories from this device.');
      } else {
        setLastError(err instanceof Error ? err.message : 'Unable to load local workspace data.');
      }
    }
  }, []);

  useEffect(() => {
    refreshAllData();
  }, [refreshAllData]);

  // Persist a bounded organizer snapshot locally so read-only assistance survives a disconnection.
  useEffect(() => {
    if (organizerDataLoaded) {
      saveOfflineArchive({ memories, notes, tasks, reminders, conversations });
    }
  }, [organizerDataLoaded, memories, notes, tasks, reminders, conversations]);

  // Live clock + periodic reminder due check + lightweight telemetry refresh
  useEffect(() => {
    const clockTimer = setInterval(() => setClock(new Date()), 1000);
    const sysTimer = setInterval(() => {
      refreshStatusAndTelemetry();
    }, 30000);
    return () => {
      clearInterval(clockTimer);
      clearInterval(sysTimer);
    };
  }, [refreshStatusAndTelemetry]);

  const dueReminders = useMemo(
    () => (privacyLocked ? [] : reminders.filter((r) => isReminderDue(r, clock))),
    [reminders, clock, privacyLocked],
  );

  // Refresh proactive suggestions only when Privacy Shutdown is off & master toggle enabled
  useEffect(() => {
    if (privacyLocked || !settings.proactiveSuggestionsEnabled) {
      setProactiveSuggestions([]);
      return;
    }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const latestUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content;
    void api
      .getProactiveSuggestions({ topic: latestUserMsg?.slice(0, 120), tz })
      .then((res) => {
        if (res.privacyLocked) {
          setProactiveSuggestions([]);
        } else {
          setProactiveSuggestions(res.suggestions);
        }
      })
      .catch(() => {
        // non-blocking
      });
  }, [
    privacyLocked,
    settings.proactiveSuggestionsEnabled,
    settings.proactiveNotificationsEnabled,
    settings.proactiveRemindersEnabled,
    settings.proactiveProjectAssistEnabled,
    settings.proactiveMemoryRetrievalEnabled,
    tasks.length,
    reminders.length,
    memories.length,
    messages.length,
  ]);

  const visibleProactiveSuggestions = useMemo(
    () =>
      privacyLocked
        ? []
        : proactiveSuggestions.filter((s) => !dismissedSuggestionIds.has(s.id)),
    [privacyLocked, proactiveSuggestions, dismissedSuggestionIds],
  );

  const sendMessageRef = useRef<(text: string) => void>(() => {});

  const repeatLastRef = useRef<() => boolean>(() => false);
  const stopSpeakingRef = useRef<() => void>(() => {});

  const voice = useVoiceEngine({
    settings,
    privacyLocked,
    onCommandCaptured: (text) => {
      if (privacyLockedRef.current) return;
      if (sectionRef.current === 'hud') {
        setHudVoiceCommand({ id: Date.now(), text });
        return;
      }
      const parsed = parseVoiceCommand32C(text);
      if (parsed.kind === 'stop_speaking') {
        stopSpeakingRef.current();
        return;
      }
      if (parsed.kind === 'repeat_last') {
        repeatLastRef.current();
        return;
      }
      if (sectionRef.current === 'vision') {
        setVisionVoiceQuestion({ id: Date.now(), text });
        return;
      }
      setSection('conversation');
      sendMessageRef.current(text);
    },
  });

  useEffect(() => {
    repeatLastRef.current = voice.repeatLastAnswer;
    stopSpeakingRef.current = voice.stopSpeaking;
  }, [voice.repeatLastAnswer, voice.stopSpeaking]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || isSending) return;
      setSection('conversation');
      setLastError(null);
      setIsSending(true);
      setStreamingText('');
      setActiveTools([]);
      voice.stopSpeaking();
      voice.beginSpeechTurn();

      const controller = new AbortController();
      abortRef.current = controller;

      let targetConvId = activeConvRef.current;
      let speakBuffer = '';
      let receivedDelta = false;

      const finishOfflineTurn = () => {
        const activeId = activeConvRef.current;
        let conversation = activeId?.startsWith('offline_')
          ? offlineConversationsRef.current.get(activeId)
          : undefined;
        if (!conversation) {
          conversation = createOfflineConversation();
          offlineConversationsRef.current.set(conversation.id, conversation);
        }
        const now = new Date().toISOString();
        const userMessage: ChatMessage = {
          id: `offline_msg_${Date.now()}_user`,
          conversationId: conversation.id,
          role: 'user',
          content: text,
          createdAt: now,
        };
        const reply = generateOfflineAssistantReply(text, {
          privacyLocked: privacyLockedRef.current,
          memories,
          notes,
          tasks,
          reminders,
        });
        const assistantMessage: ChatMessage = {
          id: `offline_msg_${Date.now()}_assistant`,
          conversationId: conversation.id,
          role: 'assistant',
          content: reply,
          createdAt: new Date().toISOString(),
          toolsUsed: ['offline_local_assistant'],
        };
        const nextMessages = [
          ...(offlineMessagesRef.current.get(conversation.id) ?? []),
          userMessage,
          assistantMessage,
        ];
        offlineMessagesRef.current.set(conversation.id, nextMessages);
        const updatedConversation = {
          ...conversation,
          updatedAt: assistantMessage.createdAt,
          messageCount: nextMessages.length,
        };
        offlineConversationsRef.current.set(conversation.id, updatedConversation);
        activeConvRef.current = conversation.id;
        setActiveConversationId(conversation.id);
        setConversations((prev) => [
          updatedConversation,
          ...prev.filter((item) => item.id !== conversation.id),
        ]);
        setMessages(nextMessages);
        setStreamingText('');
        setActiveTools([]);
        setIsSending(false);
        setLastError(null);
        if (settings.autoSpeak) voice.enqueueSpeech(reply);
        voice.completeSpeechTurn();
      };

      if (!isOnline) {
        finishOfflineTurn();
        return;
      }

      await streamChat(
        {
          conversationId: targetConvId,
          prompt: text,
          visualContext: privacyLockedRef.current ? null : lastVisualContext,
        },
        {
          onStart: ({ conversation, userMessage }) => {
            targetConvId = conversation.id;
            setActiveConversationId(conversation.id);
            setConversations((prev) => {
              const filtered = prev.filter((c) => c.id !== conversation.id);
              return [conversation, ...filtered];
            });
            setMessages((prev) => [...prev, userMessage]);
          },
          onDelta: (chunk) => {
            receivedDelta = true;
            setStreamingText((prev) => prev + chunk);
            if (settings.autoSpeak) {
              speakBuffer += chunk;
              // Emit each completed sentence immediately so voice starts while text is still streaming
              let extracted = extractSpeakableSentence(speakBuffer);
              while (extracted.sentence) {
                voice.enqueueSpeech(extracted.sentence);
                speakBuffer = extracted.remainder;
                extracted = extractSpeakableSentence(speakBuffer);
              }
            }
          },
          onTool: (name) => {
            setActiveTools((prev) => (prev.includes(name) ? prev : [...prev, name]));
          },
          onOrganiserChanged: () => {
            refreshOrganiser();
          },
          onDone: ({ assistantMessage, conversation }) => {
            setStreamingText('');
            setActiveTools([]);
            setIsSending(false);
            setMessages((prev) => [...prev, assistantMessage]);
            if (conversation) {
              setConversations((prev) => {
                const filtered = prev.filter((c) => c.id !== conversation.id);
                return [conversation, ...filtered];
              });
            }
            refreshStatusAndTelemetry();
            if (settings.autoSpeak) {
              if (speakBuffer.trim()) {
                const flushed = extractSpeakableSentence(speakBuffer, true);
                if (flushed.sentence) {
                  voice.enqueueSpeech(flushed.sentence);
                }
                speakBuffer = '';
              }
            }
            voice.completeSpeechTurn();
          },
          onError: ({ message, assistantMessage }) => {
            if (!receivedDelta && isNetworkUnavailableError(new Error(message))) {
              finishOfflineTurn();
              return;
            }
            setStreamingText('');
            setActiveTools([]);
            setIsSending(false);
            voice.completeSpeechTurn();
            const safeMessage = formatUserFriendlyError(new Error(message), 'chat');
            setLastError(safeMessage);
            if (assistantMessage) {
              setMessages((prev) => [...prev, { ...assistantMessage, error: safeMessage }]);
            } else {
              setMessages((prev) => [
                ...prev,
                {
                  id: `err_${Date.now()}`,
                  conversationId: targetConvId ?? 'local',
                  role: 'assistant',
                  content: '',
                  createdAt: new Date().toISOString(),
                  error: safeMessage,
                },
              ]);
            }
          },
        },
        controller.signal,
      ).catch((err) => {
        if (!receivedDelta && isNetworkUnavailableError(err)) {
          finishOfflineTurn();
          return;
        }
        if (!isAbortError(err)) {
          setLastError(formatUserFriendlyError(err, 'chat'));
        }
        voice.completeSpeechTurn();
        setStreamingText('');
        setActiveTools([]);
        setIsSending(false);
      });
    },
    [
      isOnline,
      isSending,
      lastVisualContext,
      memories,
      notes,
      refreshOrganiser,
      refreshStatusAndTelemetry,
      reminders,
      settings.autoSpeak,
      tasks,
      voice,
    ],
  );

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  const handleStopGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsSending(false);
    setStreamingText('');
    setActiveTools([]);
  };

  const handleSelectConversation = async (id: string) => {
    setActiveConversationId(id);
    activeConvRef.current = id;
    setLastError(null);
    if (id.startsWith('offline_')) {
      setMessages(offlineMessagesRef.current.get(id) ?? []);
      return;
    }
    if (!isOnline) {
      setMessages([]);
      setLastError('Saved conversation messages are not cached offline. Start an Offline session to chat from this device.');
      return;
    }
    const msgs = await api.listMessages(id);
    setMessages(msgs);
  };

  const handleNewConversation = async () => {
    if (!isOnline) {
      const conv = createOfflineConversation();
      offlineConversationsRef.current.set(conv.id, conv);
      setConversations((prev) => [conv, ...prev]);
      setActiveConversationId(conv.id);
      activeConvRef.current = conv.id;
      setMessages([]);
      setLastError(null);
      setContextResetNotice(null);
      return;
    }
    let conv: Conversation;
    try {
      conv = await api.createConversation('New conversation');
    } catch (err) {
      if (!isNetworkUnavailableError(err)) {
        setLastError(formatUserFriendlyError(err, 'chat'));
        return;
      }
      conv = createOfflineConversation();
      offlineConversationsRef.current.set(conv.id, conv);
    }
    setConversations((prev) => [conv, ...prev]);
    setActiveConversationId(conv.id);
    activeConvRef.current = conv.id;
    setMessages([]);
    setLastError(null);
    setContextResetNotice(null);
  };

  const handleResetContext = async () => {
    if (!activeConversationId) return;
    if (activeConversationId.startsWith('offline_')) {
      offlineMessagesRef.current.set(activeConversationId, []);
      setMessages([]);
      setContextResetNotice('Offline session cleared on this device. It is not synced.');
      setTimeout(() => setContextResetNotice(null), 4000);
      return;
    }
    if (!isOnline) {
      setContextResetNotice('Reconnect to reset context for a saved conversation.');
      setTimeout(() => setContextResetNotice(null), 4000);
      return;
    }
    await api.resetConversationContext(activeConversationId);
    setContextResetNotice('Context reset. New messages start fresh while history stays saved.');
    setTimeout(() => setContextResetNotice(null), 4000);
  };

  const handleDeleteConversation = async (id: string) => {
    if (id.startsWith('offline_')) {
      offlineMessagesRef.current.delete(id);
      offlineConversationsRef.current.delete(id);
      const remaining = conversations.filter((c) => c.id !== id);
      setConversations(remaining);
      if (activeConversationId === id) {
        const nextOffline = remaining.find((conversation) => conversation.id.startsWith('offline_'));
        setActiveConversationId(nextOffline?.id ?? null);
        activeConvRef.current = nextOffline?.id ?? null;
        setMessages(nextOffline ? offlineMessagesRef.current.get(nextOffline.id) ?? [] : []);
      }
      return;
    }
    if (!isOnline) {
      setLastError('Reconnect before deleting a saved conversation. Nothing was deleted.');
      return;
    }
    await api.deleteConversation(id);
    const remaining = conversations.filter((c) => c.id !== id);
    setConversations(remaining);
    if (activeConversationId === id) {
      if (remaining.length > 0) {
        setActiveConversationId(remaining[0].id);
        const msgs = await api.listMessages(remaining[0].id);
        setMessages(msgs);
      } else {
        setActiveConversationId(null);
        setMessages([]);
      }
    }
    refreshStatusAndTelemetry();
  };

  const handleResolveMemoryProposal = async (
    messageId: string,
    proposal: MemoryProposal,
    approved: boolean,
  ) => {
    if (!activeConversationId) return;
    const res = await api.resolveProposal(messageId, {
      conversationId: activeConversationId,
      proposalType: 'memory',
      proposalId: proposal.id,
      resolution: approved ? 'approved' : 'dismissed',
    });
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, memoryProposals: res.memoryProposals ?? m.memoryProposals } : m,
      ),
    );
    if (res.savedMemory) {
      setMemories((prev) => [res.savedMemory!, ...prev]);
      refreshStatusAndTelemetry();
    }
  };

  const handleResolveActionProposal = async (
    messageId: string,
    proposal: ActionProposal,
    confirm: boolean,
  ) => {
    if (!activeConversationId) return;
    const res = await api.resolveProposal(messageId, {
      conversationId: activeConversationId,
      proposalType: 'action',
      proposalId: proposal.id,
      resolution: confirm ? 'confirmed' : 'cancelled',
    });
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, actionProposals: res.actionProposals ?? m.actionProposals } : m,
      ),
    );
  };

  const handleUpdateSettings = async (patch: Partial<KarenSettings>) => {
    const updated = await api.updateSettings(patch);
    setSettings(updated);
    refreshStatusAndTelemetry();
  };

  const handleCreateMemory = async (
    content: string,
    category: MemoryCategory,
    options?: { retentionPolicy?: MemoryRetentionPolicy },
  ) => {
    const created = await api.createMemory(content, category, options);
    setMemories((prev) => [created, ...prev]);
    refreshStatusAndTelemetry();
  };

  const handleUpdateMemory = async (
    id: string,
    patch: Partial<Pick<MemoryItem, 'content' | 'category' | 'includeInContext' | 'retentionPolicy'>>,
  ) => {
    const updated = await api.updateMemory(id, patch);
    setMemories((prev) => prev.map((m) => (m.id === id ? updated : m)));
  };

  const handleDeleteMemory = async (id: string): Promise<string | undefined> => {
    const res = await api.deleteMemory(id);
    setMemories((prev) => prev.filter((m) => m.id !== id));
    refreshStatusAndTelemetry();
    return res.deletionPlan?.userConfirmationMessage;
  };

  const handleClearMemories = async (category: MemoryCategory | 'all'): Promise<string> => {
    const res = await api.clearMemories(category);
    if (category === 'all') {
      setMemories([]);
    } else {
      setMemories((prev) => prev.filter((m) => m.category !== category));
    }
    refreshStatusAndTelemetry();
    return res.message;
  };

  const handleMergeCloudRecords = async (pulled: CloudPullResult) => {
    let addedMemories = 0;
    let addedNotes = 0;

    if (pulled.profile) {
      const patch: Partial<KarenSettings> = {};
      if (pulled.profile.activeProfile) patch.activeContextProfile = pulled.profile.activeProfile;
      if (typeof pulled.profile.lowBandwidthMode === 'boolean') {
        patch.lowBandwidthMode = pulled.profile.lowBandwidthMode;
      }
      if (typeof pulled.profile.dailyRequestLimit === 'number') {
        patch.dailyRequestLimit = pulled.profile.dailyRequestLimit;
      }
      if (typeof pulled.profile.dailySpendLimitUsd === 'number') {
        patch.dailySpendLimitUsd = pulled.profile.dailySpendLimitUsd;
      }
      if (Object.keys(patch).length > 0) {
        await handleUpdateSettings(patch).catch(() => {});
      }
    }

    const existingMemNorm = new Set(memories.map((m) => m.content.trim().toLowerCase()));
    for (const cm of pulled.memories) {
      const norm = cm.content.trim().toLowerCase();
      if (!norm || existingMemNorm.has(norm)) continue;
      try {
        const created = await api.createMemory(cm.content, cm.category);
        setMemories((prev) => [created, ...prev]);
        existingMemNorm.add(norm);
        addedMemories += 1;
      } catch {
        // skip duplicates (409) or blocked items
      }
    }

    const existingNoteKeys = new Set(
      notes.map((n) => `${n.title.trim().toLowerCase()}::${n.content.trim().slice(0, 40).toLowerCase()}`),
    );
    for (const cn of pulled.notes) {
      const key = `${cn.title.trim().toLowerCase()}::${cn.content.trim().slice(0, 40).toLowerCase()}`;
      if (!cn.title.trim() || existingNoteKeys.has(key)) continue;
      try {
        const created = await api.createNote({
          title: cn.title,
          content: cn.content,
          category: cn.category,
        });
        setNotes((prev) => [created, ...prev]);
        existingNoteKeys.add(key);
        addedNotes += 1;
      } catch {
        // skip failed note merge
      }
    }

    refreshStatusAndTelemetry();
    return { addedMemories, addedNotes };
  };

  const handleCreateTask = async (input: {
    title: string;
    notes?: string;
    priority: Priority;
    dueDate?: string | null;
  }) => {
    const created = await api.createTask(input);
    setTasks((prev) => [created, ...prev]);
    refreshStatusAndTelemetry();
  };

  const handleToggleTask = async (task: TaskItem) => {
    const updated = await api.updateTask(task.id, { completed: !task.completed });
    setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
    refreshStatusAndTelemetry();
  };

  const handleDeleteTask = async (id: string) => {
    await api.deleteTask(id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
    refreshStatusAndTelemetry();
  };

  const handleCreateReminder = async (input: {
    title: string;
    remindAt: string;
    priority: Priority;
  }) => {
    const created = await api.createReminder(input);
    setReminders((prev) => [...prev, created].sort((a, b) => a.remindAt.localeCompare(b.remindAt)));
    refreshStatusAndTelemetry();
  };

  const handleDismissReminder = async (reminder: ReminderItem) => {
    const updated = await api.updateReminder(reminder.id, { dismissed: true });
    setReminders((prev) => prev.map((r) => (r.id === reminder.id ? updated : r)));
    refreshStatusAndTelemetry();
  };

  const handleSnoozeReminder = async (reminder: ReminderItem, minutes: number) => {
    const nextIso = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    const updated = await api.updateReminder(reminder.id, { remindAt: nextIso, dismissed: false });
    setReminders((prev) =>
      prev.map((r) => (r.id === reminder.id ? updated : r)).sort((a, b) => a.remindAt.localeCompare(b.remindAt)),
    );
  };

  const handleDeleteReminder = async (id: string) => {
    await api.deleteReminder(id);
    setReminders((prev) => prev.filter((r) => r.id !== id));
    refreshStatusAndTelemetry();
  };

  const handleCreateNote = async (input: { title: string; content: string; category?: string }) => {
    const created = await api.createNote(input);
    setNotes((prev) => [created, ...prev]);
    refreshStatusAndTelemetry();
  };

  const handleDeleteNote = async (id: string) => {
    await api.deleteNote(id);
    setNotes((prev) => prev.filter((n) => n.id !== id));
    refreshStatusAndTelemetry();
  };

  const handleCreateAction = async (input: {
    label: string;
    kind: 'website' | 'desktop_app';
    target: string;
    commandHint?: string;
    description?: string;
  }) => {
    const created = await api.createAction(input);
    setActions((prev) => [...prev, created]);
    refreshStatusAndTelemetry();
  };

  const handleToggleAction = async (id: string, enabled: boolean) => {
    const updated = await api.toggleAction(id, enabled);
    setActions((prev) => prev.map((a) => (a.id === id ? updated : a)));
    refreshStatusAndTelemetry();
  };

  const handleDeleteAction = async (id: string) => {
    await api.deleteAction(id);
    setActions((prev) => prev.filter((a) => a.id !== id));
    refreshStatusAndTelemetry();
  };

  const handleClearHistory = async () => {
    await api.clearConversations();
    setConversations([]);
    setActiveConversationId(null);
    setMessages([]);
    refreshStatusAndTelemetry();
  };

  const activity: AssistantActivity = voice.listening
    ? 'listening'
    : voice.transcribing || isSending
      ? 'thinking'
      : voice.speaking
        ? 'speaking'
        : lastError || voice.voiceError
          ? 'error'
          : 'idle';

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === section)?.label ?? 'Dashboard';

  return (
    <div className="flex min-h-screen bg-[#090B10] text-[#E6E8ED]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[#E6E8ED]/8 bg-[#0B0E14]/95 lg:flex">
        <div className="flex h-16 flex-col justify-center border-b border-[#E6E8ED]/8 px-5">
          <button
            type="button"
            onClick={() => setSection('dashboard')}
            className="text-left font-display text-lg font-semibold tracking-[0.22em] text-[#E6E8ED] whitespace-nowrap"
          >
            KAREN
          </button>
          <span className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.22em] text-[#C5A46D]/85">
            JANEX Robotics
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border border-[#C5A46D]/28 bg-[#C5A46D]/12 text-[#E6E8ED]'
                    : 'border border-transparent text-[#9299A5] hover:bg-[#171B23]/80 hover:text-[#E6E8ED]'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#C5A46D]' : ''}`} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#E6E8ED]/8 px-5 py-4 text-xs text-[#9299A5]">
          <p className="font-medium text-[#E6E8ED]">
            {status?.online ? (status.aiConfigured ? 'Online · AI ready' : 'Online · Key needed') : 'Connecting...'}
          </p>
          <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#9299A5]">
            {settings.model}
          </p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 flex w-72 flex-col border-r border-[#E6E8ED]/10 bg-[#0B0E14]/98">
            <div className="flex h-16 items-center justify-between border-b border-[#E6E8ED]/10 px-5">
              <div>
                <span className="block font-display text-lg font-semibold tracking-[0.22em] text-[#E6E8ED]">
                  KAREN
                </span>
                <span className="block text-[10px] font-medium uppercase tracking-[0.2em] text-[#C5A46D]/85">
                  JANEX Robotics
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-lg p-1.5 text-[#9299A5] hover:bg-[#171B23] hover:text-[#E6E8ED]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3" aria-label="Mobile navigation">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const active = section === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setSection(id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-medium whitespace-nowrap ${
                      active
                        ? 'border border-[#C5A46D]/28 bg-[#C5A46D]/12 text-[#E6E8ED]'
                        : 'border border-transparent text-[#9299A5] hover:bg-[#171B23]/80 hover:text-[#E6E8ED]'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#C5A46D]' : ''}`} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-[#E6E8ED]/10 px-5 py-4 text-xs text-[#9299A5]">
              <p className="font-medium text-[#E6E8ED]">
                {status?.online ? (status.aiConfigured ? 'Online · AI ready' : 'Online · Key needed') : 'Connecting...'}
              </p>
              <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#9299A5]">
                {settings.model}
              </p>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex min-h-16 items-center justify-between gap-3 border-b border-[#E6E8ED]/8 bg-[#090B10]/85 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-xl sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-2 text-[#9299A5] hover:bg-[#171B23] hover:text-[#E6E8ED] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h2 className="truncate font-display text-base font-medium tracking-wide text-[#E6E8ED]">
              {currentNavLabel}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            {!isOnline && (
              <span
                className="inline-flex items-center gap-1 rounded-md border border-[#C5A46D]/45 bg-[#171B23] px-2 py-1 text-[11px] font-medium text-[#D6BA88]"
                data-testid="header-offline-badge"
              >
                <WifiOff className="h-3 w-3" />
                <span>Offline</span>
              </span>
            )}
            <PWAInstallButton compact />
            <div className="hidden w-28 items-center sm:flex" title={`Audio signal · ${activity}`}>
              <FrequencyBarGraph
                activity={activity}
                micLevel={voice.micLevel}
                frequencyDataRef={voice.frequencyDataRef}
                variant="header"
                height={22}
                barCount={16}
                showPeaks={false}
                testId="header-frequency-graph"
              />
            </div>
            <span className="hidden font-mono text-xs tabular-nums text-[#9299A5] md:inline">
              {clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
            <button
              type="button"
              onClick={voice.togglePushToTalk}
              disabled={voice.transcribing || privacyLocked}
              aria-label={
                privacyLocked
                  ? 'Microphone disabled during privacy shutdown'
                  : voice.transcribing
                    ? 'Transcribing audio'
                    : voice.listening
                      ? 'Stop voice listening'
                      : 'Activate microphone'
              }
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 ${
                voice.listening
                  ? 'karen-btn-gold'
                  : 'border border-[#C5A46D]/32 bg-[#C5A46D]/12 text-[#D6BA88] hover:bg-[#C5A46D]/20'
              }`}
            >
              {voice.listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              <span>
                {privacyLocked
                  ? 'Privacy Off'
                  : voice.transcribing
                    ? 'Transcribing'
                    : voice.listening
                      ? 'Listening'
                      : 'Speak'}
              </span>
            </button>
          </div>
        </header>

        {/* Due reminder notification bar (suppressed in Mobile HUD when privacy option enabled) */}
        {dueReminders.length > 0 &&
          !(section === 'hud' && settings.hudHideSensitiveNotifications) && (
          <div className="border-b border-[#C5A46D]/25 bg-[#171B23]/92 px-4 py-2.5 sm:px-6">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 text-xs text-[#D6BA88]">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 shrink-0 text-[#C5A46D]" />
                <span>
                  Reminder due: <strong className="font-semibold text-[#E6E8ED]">{dueReminders[0].title}</strong>
                  {dueReminders.length > 1 ? ` (+${dueReminders.length - 1} more)` : ''}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleSnoozeReminder(dueReminders[0], 15)}
                  className="underline decoration-[#C5A46D]/50 underline-offset-2 hover:text-[#E6E8ED]"
                >
                  Snooze 15m
                </button>
                <button
                  type="button"
                  onClick={() => handleDismissReminder(dueReminders[0])}
                  className="font-medium text-[#E6E8ED] hover:text-[#C5A46D] hover:underline"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Offline status banner (visible on all viewports including Android PWA) */}
        {!isOnline && (
          <div
            role="status"
            aria-live="polite"
            className="border-b border-[#C5A46D]/30 bg-[#171B23]/95 px-4 py-2 text-xs text-[#D6BA88] sm:px-6"
            data-testid="offline-mode-banner"
          >
            <div className="mx-auto flex max-w-6xl items-center gap-2">
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#C5A46D]" />
              <span>
                Offline mode — KAREN can read cached tasks, reminders, notes, and approved memories on this device. Offline chats are temporary and not synced; general AI and live web return when reconnected.
              </span>
            </div>
          </div>
        )}

        {/* Dismissible connection / error banner */}
        {lastError && (
          <div
            role="alert"
            className="border-b border-rose-400/30 bg-[#1d1418]/92 px-4 py-2 text-xs text-rose-100 sm:px-6"
            data-testid="app-error-banner"
          >
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-300" />
                <span className="truncate sm:whitespace-normal">{lastError}</span>
              </div>
              <button
                type="button"
                onClick={() => setLastError(null)}
                aria-label="Dismiss error message"
                className="shrink-0 rounded-md p-1 text-rose-200 hover:bg-rose-900/40"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 px-4 py-6 pb-24 sm:px-6 lg:pb-6">
          {section === 'dashboard' && (
            <DashboardView
              activity={activity}
              micLevel={voice.micLevel}
              frequencyDataRef={voice.frequencyDataRef}
              listening={voice.listening}
              transcribing={voice.transcribing}
              wakeModeActive={voice.wakeModeActive}
              speaking={voice.speaking}
              interimTranscript={voice.interimTranscript}
              voiceError={voice.voiceError}
              status={status}
              telemetry={telemetry}
              tasks={tasks}
              reminders={reminders}
              actions={actions}
              onTogglePushToTalk={voice.togglePushToTalk}
              onStopSpeaking={voice.stopSpeaking}
              onQuickPrompt={sendMessage}
              onToggleTask={handleToggleTask}
              onDismissReminder={handleDismissReminder}
              onNavigate={setSection}
              onRequestAction={setConfirmDialog}
            />
          )}

          {section === 'conversation' && (
            <ConversationView
              conversations={conversations}
              activeConversationId={activeConversationId}
              messages={messages}
              streamingText={streamingText}
              activeTools={activeTools}
              activity={activity}
              micLevel={voice.micLevel}
              listening={voice.listening}
              transcribing={voice.transcribing}
              speaking={voice.speaking}
              interimTranscript={voice.interimTranscript}
              voiceError={voice.voiceError}
              isSending={isSending}
              onSelectConversation={handleSelectConversation}
              onNewConversation={handleNewConversation}
              onDeleteConversation={handleDeleteConversation}
              onSendMessage={sendMessage}
              onStopGeneration={handleStopGeneration}
              onToggleMic={voice.togglePushToTalk}
              onSpeakText={voice.speak}
              onStopSpeaking={voice.stopSpeaking}
              onResolveMemoryProposal={handleResolveMemoryProposal}
              onResolveActionProposal={handleResolveActionProposal}
              onRequestAction={setConfirmDialog}
              onResetContext={handleResetContext}
              proactiveSuggestions={visibleProactiveSuggestions}
              onDismissSuggestion={(id) =>
                setDismissedSuggestionIds((prev) => new Set(prev).add(id))
              }
              contextResetNotice={contextResetNotice}
            />
          )}

          {section === 'vision' && (
            <VisionView
              settings={settings}
              listening={voice.listening}
              transcribing={voice.transcribing}
              speaking={voice.speaking}
              voiceCapturedQuestion={visionVoiceQuestion}
              onStartVoiceQuestion={voice.togglePushToTalk}
              onSpeakText={voice.speak}
              onStopSpeaking={voice.stopSpeaking}
              onUpdateSettings={handleUpdateSettings}
            />
          )}

          {section === 'hud' && (
            <MobileHudView
              settings={settings}
              listening={voice.listening}
              transcribing={voice.transcribing}
              speaking={voice.speaking}
              speechPaused={voice.speechPaused}
              micPermission={voice.micPermission}
              lastRecognizedText={voice.lastRecognizedText}
              lastSpokenText={voice.lastSpokenText}
              voiceError={voice.voiceError}
              interimTranscript={voice.interimTranscript}
              voiceCapturedCommand={hudVoiceCommand}
              onStartVoiceQuestion={voice.togglePushToTalk}
              onInterruptAndListen={voice.interruptAndListen}
              onShutdownMicrophone={voice.shutdownMicrophone}
              onStopListening={voice.stopListening}
              onSpeakText={voice.speak}
              onPauseSpeaking={voice.pauseSpeaking}
              onResumeSpeaking={voice.resumeSpeaking}
              onRepeatLastAnswer={voice.repeatLastAnswer}
              onStopSpeaking={voice.stopSpeaking}
              onAskConversation={(prompt) => {
                void sendMessage(prompt);
              }}
              onUpdateSettings={handleUpdateSettings}
              onSaveMemory={handleCreateMemory}
              onSaveNote={handleCreateNote}
              onNavigate={setSection}
              initialPrivacyLocked={privacyLocked}
              onPrivacyLockChange={setPrivacyLocked}
              onVisualContextUpdate={setLastVisualContext}
            />
          )}

          {section === 'organiser' && (
            <OrganiserView
              tasks={tasks}
              reminders={reminders}
              notes={notes}
              onCreateTask={handleCreateTask}
              onToggleTask={handleToggleTask}
              onDeleteTask={handleDeleteTask}
              onCreateReminder={handleCreateReminder}
              onDismissReminder={handleDismissReminder}
              onSnoozeReminder={handleSnoozeReminder}
              onDeleteReminder={handleDeleteReminder}
              onCreateNote={handleCreateNote}
              onDeleteNote={handleDeleteNote}
            />
          )}

          {section === 'memory' && (
            <MemoryView
              memories={memories}
              conversations={conversations}
              defaultRetention={settings.defaultMemoryRetention}
              isOnline={isOnline}
              onCreateMemory={handleCreateMemory}
              onUpdateMemory={handleUpdateMemory}
              onDeleteMemory={handleDeleteMemory}
              onClearMemories={handleClearMemories}
              onSelectConversation={(id) => {
                void handleSelectConversation(id);
                setSection('conversation');
              }}
            />
          )}

          {section === 'voice' && (
            <VoiceSettingsView
              settings={settings}
              voices={voice.voices}
              recorderSupported={voice.recorderSupported}
              sttSupported={voice.sttSupported}
              ttsSupported={voice.ttsSupported}
              isOnline={isOnline}
              micPermission={voice.micPermission}
              listening={voice.listening}
              transcribing={voice.transcribing}
              wakeModeActive={voice.wakeModeActive}
              speaking={voice.speaking}
              speechPaused={voice.speechPaused}
              lastRecognizedText={voice.lastRecognizedText}
              lastSpokenText={voice.lastSpokenText}
              micLevel={voice.micLevel}
              frequencyDataRef={voice.frequencyDataRef}
              interimTranscript={voice.interimTranscript}
              voiceError={voice.voiceError}
              activity={activity}
              onUpdateSettings={handleUpdateSettings}
              onTogglePushToTalk={voice.togglePushToTalk}
              onToggleWakeMode={voice.toggleWakeMode}
              onInterruptAndListen={voice.interruptAndListen}
              onShutdownMicrophone={voice.shutdownMicrophone}
              onSpeakSample={() =>
                voice.speak(
                  'Hello. I am KAREN, your personal AI assistant. Voice output is configured and ready.',
                )
              }
              onPauseSpeaking={voice.pauseSpeaking}
              onResumeSpeaking={voice.resumeSpeaking}
              onRepeatLastAnswer={voice.repeatLastAnswer}
              onStopSpeaking={voice.stopSpeaking}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              settings={settings}
              status={status}
              telemetry={telemetry}
              actions={actions}
              memories={memories}
              notes={notes}
              conversations={conversations}
              isOnline={isOnline}
              onUpdateSettings={handleUpdateSettings}
              onMergeCloudRecords={handleMergeCloudRecords}
              onCreateAction={handleCreateAction}
              onToggleAction={handleToggleAction}
              onDeleteAction={handleDeleteAction}
              onClearHistory={handleClearHistory}
              onNavigate={setSection}
            />
          )}
        </main>
      </div>

      {/* Android / Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Quick mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E6E8ED]/10 bg-[#0B0E14]/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg lg:hidden"
        data-testid="mobile-bottom-nav"
      >
        <div className="mx-auto grid max-w-md grid-cols-5">
          {MOBILE_NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] font-medium transition-colors ${
                  active
                    ? 'text-[#C5A46D]'
                    : 'text-[#9299A5] hover:text-[#E6E8ED] active:text-[#D6BA88]'
                }`}
              >
                {active && (
                  <span
                    className="absolute top-0 h-0.5 w-8 rounded-full bg-[#C5A46D]"
                    aria-hidden="true"
                  />
                )}
                <Icon className="h-4.5 w-4.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <ActionConfirmModal action={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </div>
  );
}
