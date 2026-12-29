import type { RefObject } from 'react';
import {
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  ShieldOff,
  Square,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  deriveVoiceHudState,
  formatMicPermissionLabel,
  getVoiceLanguageOption,
  SUPPORTED_VOICE_LANGUAGES,
  type MicPermissionStatus,
} from '../lib/voiceLogic';
import type { AssistantActivity, KarenSettings, NeuralVoiceId } from '../types';
import { AudioWaveform, KarenCore } from './KarenCore';

interface VoiceSettingsViewProps {
  settings: KarenSettings;
  voices: SpeechSynthesisVoice[];
  recorderSupported: boolean;
  sttSupported: boolean;
  ttsSupported: boolean;
  isOnline: boolean;
  micPermission: MicPermissionStatus;
  listening: boolean;
  transcribing: boolean;
  wakeModeActive: boolean;
  speaking: boolean;
  speechPaused: boolean;
  lastRecognizedText: string;
  lastSpokenText: string;
  micLevel: number;
  frequencyDataRef: RefObject<Uint8Array | null>;
  interimTranscript: string;
  voiceError: string | null;
  activity: AssistantActivity;
  onUpdateSettings: (patch: Partial<KarenSettings>) => Promise<void>;
  onTogglePushToTalk: () => void;
  onToggleWakeMode: () => void;
  onInterruptAndListen: () => void;
  onShutdownMicrophone: () => void;
  onSpeakSample: () => void;
  onPauseSpeaking: () => void;
  onResumeSpeaking: () => void;
  onRepeatLastAnswer: () => void;
  onStopSpeaking: () => void;
}

export function VoiceSettingsView({
  settings,
  voices,
  recorderSupported,
  sttSupported,
  ttsSupported,
  isOnline,
  micPermission,
  listening,
  transcribing,
  wakeModeActive,
  speaking,
  speechPaused,
  lastRecognizedText,
  lastSpokenText,
  micLevel,
  frequencyDataRef,
  interimTranscript,
  voiceError,
  activity,
  onUpdateSettings,
  onTogglePushToTalk,
  onToggleWakeMode,
  onInterruptAndListen,
  onShutdownMicrophone,
  onSpeakSample,
  onPauseSpeaking,
  onResumeSpeaking,
  onRepeatLastAnswer,
  onStopSpeaking,
}: VoiceSettingsViewProps) {
  const selectedLang = getVoiceLanguageOption(settings.sttLanguage);
  const voiceState = deriveVoiceHudState({
    listening,
    recognising: transcribing,
    thinking: activity === 'thinking' && !transcribing,
    speaking,
    speechPaused,
    isOnline,
    micPermission,
    recorderSupported,
    sttSupported,
  });

  const statusTone =
    voiceState.state === 'listening'
      ? 'text-[#C5A46D]'
      : voiceState.state === 'recognising' || voiceState.state === 'thinking'
        ? 'text-[#E6E8ED]'
        : voiceState.state === 'speaking'
          ? 'text-[#D6BA88]'
          : voiceState.state === 'mic_disabled'
            ? 'text-[#E57373]'
            : 'text-[#9299A5]';

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium tracking-[0.2em] text-[#C5A46D]">
            VOICE INTELLIGENCE
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#E6E8ED]">
            Voice interface
          </h1>
          <p className="mt-1 text-sm text-[#9299A5]">
            Natural conversational voice, multilingual speech, and foreground microphone controls. Raw audio is never saved on disk.
          </p>
        </div>
        <div className="text-xs text-[#9299A5]">
          <span className={`font-medium ${statusTone}`} data-testid="voice-settings-status">
            {voiceState.label}
          </span>
          <span className="mx-2 opacity-40">·</span>
          <span>
            Mic: <strong className="font-medium text-[#E6E8ED]">{formatMicPermissionLabel(micPermission)}</strong>
          </span>
        </div>
      </div>

      {/* Signature Voice Orb Stage */}
      <section className="karen-glass flex flex-col items-center rounded-2xl px-5 py-8 text-center sm:px-8">
        <KarenCore activity={activity} micLevel={micLevel} size="lg" label={voiceState.label} />

        <div className="mt-6 w-full max-w-xl">
          <AudioWaveform
            activity={activity}
            micLevel={micLevel}
            frequencyDataRef={frequencyDataRef}
            height={58}
          />
        </div>

        {(interimTranscript || voiceError) && (
          <p
            className={`mt-3 max-w-lg text-sm ${
              voiceError ? 'text-[#E57373]' : 'text-[#C5A46D]'
            }`}
          >
            {voiceError || interimTranscript}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onTogglePushToTalk}
            disabled={transcribing}
            className={`inline-flex min-h-12 items-center gap-2.5 rounded-xl px-6 py-3 text-sm font-semibold whitespace-nowrap disabled:opacity-60 ${
              listening && !wakeModeActive
                ? 'karen-btn-gold'
                : 'border border-[#C5A46D]/50 bg-[#C5A46D]/12 text-[#E6E8ED] transition-colors hover:bg-[#C5A46D]/22'
            }`}
            data-testid="voice-ptt-button"
          >
            {listening && !wakeModeActive ? (
              <MicOff className="h-4 w-4 text-[#090B10]" />
            ) : (
              <Mic className="h-4 w-4 text-[#C5A46D]" />
            )}
            <span>
              {transcribing
                ? 'Recognising...'
                : listening && !wakeModeActive
                  ? 'Stop & transcribe'
                  : 'Push-to-talk'}
            </span>
          </button>

          {speaking && (
            <button
              type="button"
              onClick={onInterruptAndListen}
              className="karen-btn-gold inline-flex min-h-12 items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold"
              data-testid="voice-barge-in-button"
            >
              <Zap className="h-4 w-4" />
              <span>Interrupt &amp; Ask</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleWakeMode}
            disabled={transcribing || !sttSupported}
            className={`inline-flex min-h-12 items-center gap-2 rounded-xl px-4 py-3 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-40 ${
              wakeModeActive
                ? 'karen-btn-gold'
                : 'border border-[#E6E8ED]/12 bg-[#090B10]/60 text-[#E6E8ED] hover:border-[#C5A46D]/40'
            }`}
          >
            <span>{wakeModeActive ? 'Stop wake listener' : 'Foreground wake'}</span>
          </button>

          <button
            type="button"
            onClick={onShutdownMicrophone}
            className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#E57373]/35 bg-[#E57373]/10 px-4 py-3 text-xs font-semibold text-[#F4B4B4] transition-colors hover:bg-[#E57373]/20"
            data-testid="voice-mic-shutdown"
          >
            <ShieldOff className="h-3.5 w-3.5" />
            <span>Mic off</span>
          </button>
        </div>

        <p className="mt-4 max-w-lg text-xs text-[#9299A5]">
          {recorderSupported
            ? sttSupported
              ? 'Single foreground microphone stream with echo cancellation. Server-side transcription keeps credentials protected.'
              : 'Foreground microphone stream transcribed securely on the server.'
            : sttSupported
              ? 'Using browser SpeechRecognition for voice input.'
              : 'Microphone input is unavailable in this browser — use Chrome over HTTPS.'}
        </p>

        {(lastRecognizedText || lastSpokenText) && (
          <div className="mt-6 grid w-full max-w-2xl gap-4 border-t border-[#E6E8ED]/8 pt-5 text-left sm:grid-cols-2">
            <div className="rounded-xl bg-[#090B10]/55 p-4">
              <p className="text-[11px] font-medium tracking-wider text-[#9299A5]">
                Last recognised speech
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-[#E6E8ED]">
                {lastRecognizedText || 'No speech captured yet.'}
              </p>
            </div>
            <div className="rounded-xl bg-[#090B10]/55 p-4">
              <p className="text-[11px] font-medium tracking-wider text-[#C5A46D]">
                Last spoken reply
              </p>
              <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-[#E6E8ED]">
                {lastSpokenText || 'No spoken response yet.'}
              </p>
            </div>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Speech-to-Text & Wake Phrase */}
        <section className="karen-glass space-y-5 rounded-2xl p-6">
          <h2 className="font-display text-base font-semibold text-[#E6E8ED]">
            Language &amp; wake phrase
          </h2>

          <div>
            <label htmlFor="stt-language" className="mb-1.5 block text-xs text-[#9299A5]">
              Recognition &amp; speech language
            </label>
            <select
              id="stt-language"
              value={settings.sttLanguage}
              onChange={(e) => onUpdateSettings({ sttLanguage: e.target.value })}
              className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-3.5 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/60 focus:outline-none"
              data-testid="voice-language-select"
            >
              {SUPPORTED_VOICE_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                  {lang.verificationStatus === 'verify_on_device' ? ' — verify on device' : ''}
                </option>
              ))}
            </select>
            <p
              className={`mt-1.5 text-xs leading-relaxed ${
                selectedLang.verificationStatus === 'verify_on_device'
                  ? 'text-[#C5A46D]'
                  : 'text-[#9299A5]'
              }`}
            >
              {selectedLang.note}
            </p>
          </div>

          <div>
            <label htmlFor="wake-phrase" className="mb-1.5 block text-xs text-[#9299A5]">
              Wake phrase (foreground only)
            </label>
            <input
              id="wake-phrase"
              type="text"
              value={settings.wakePhrase}
              onChange={(e) => onUpdateSettings({ wakePhrase: e.target.value })}
              placeholder="hey karen"
              className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-3.5 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/60 focus:outline-none"
            />
            <p className="mt-1.5 text-xs leading-relaxed text-[#9299A5]">
              Android browsers and PWAs suspend microphone listeners when hidden. KAREN never silently records in the background and automatically releases the mic when backgrounded; always-on screen-off wake-word requires a native Android foreground service.
            </p>
          </div>

          <div className="space-y-3 border-t border-[#E6E8ED]/8 pt-4">
            <label className="flex min-h-10 cursor-pointer items-center justify-between text-sm text-[#E6E8ED]">
              <span>Auto-send when I pause speaking</span>
              <input
                type="checkbox"
                checked={settings.autoSendOnSilence}
                onChange={(e) => onUpdateSettings({ autoSendOnSilence: e.target.checked })}
                className="h-4 w-4 accent-[#C5A46D]"
              />
            </label>

            <label className="flex min-h-10 cursor-pointer items-center justify-between text-sm text-[#E6E8ED]">
              <span>Auto-speak KAREN replies</span>
              <input
                type="checkbox"
                checked={settings.autoSpeak}
                onChange={(e) => onUpdateSettings({ autoSpeak: e.target.checked })}
                className="h-4 w-4 accent-[#C5A46D]"
              />
            </label>
          </div>
        </section>

        {/* Text-to-Speech */}
        <section className="karen-glass space-y-5 rounded-2xl p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">
              Voice output
            </h2>
            <span className="text-xs text-[#C5A46D]">
              {settings.useNeuralTts ? 'Neural voice' : `${voices.length} device voices`}
            </span>
          </div>

          <label className="flex min-h-10 cursor-pointer items-center justify-between text-sm text-[#E6E8ED]">
            <span>Use neural voice (requires online quota)</span>
            <input
              type="checkbox"
              checked={settings.useNeuralTts}
              onChange={(e) => onUpdateSettings({ useNeuralTts: e.target.checked })}
              className="h-4 w-4 accent-[#C5A46D]"
            />
          </label>
          <p className="text-xs text-[#9299A5]">
            Falls back automatically to the built-in device SpeechSynthesis voice when offline or budget-capped.
          </p>

          {settings.useNeuralTts ? (
            <div>
              <label htmlFor="neural-voice" className="mb-1.5 block text-xs text-[#9299A5]">
                Voice persona
              </label>
              <select
                id="neural-voice"
                value={settings.neuralVoice}
                onChange={(e) =>
                  onUpdateSettings({ neuralVoice: e.target.value as NeuralVoiceId })
                }
                className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-3.5 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/60 focus:outline-none"
              >
                <option value="Kore">Kore — Calm, confident female (Recommended)</option>
                <option value="Zephyr">Zephyr — Crisp, bright female</option>
                <option value="Puck">Puck — Expressive, energetic</option>
                <option value="Charon">Charon — Warm, composed</option>
                <option value="Fenrir">Fenrir — Deep, analytical</option>
              </select>
            </div>
          ) : (
            <div>
              <label htmlFor="tts-voice" className="mb-1.5 block text-xs text-[#9299A5]">
                Device fallback voice
              </label>
              <select
                id="tts-voice"
                value={settings.voiceName}
                onChange={(e) => onUpdateSettings({ voiceName: e.target.value })}
                disabled={!ttsSupported}
                className="w-full rounded-xl border border-[#E6E8ED]/12 bg-[#090B10] px-3.5 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/60 focus:outline-none disabled:opacity-50"
              >
                <option value="">Automatic (best matching language voice)</option>
                {voices.map((v) => (
                  <option key={`${v.name}-${v.lang}`} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <label htmlFor="tts-rate" className="text-[#9299A5]">
                Speech rate
              </label>
              <span className="font-mono tabular-nums text-[#C5A46D]">
                {settings.voiceRate.toFixed(2)}×
              </span>
            </div>
            <input
              id="tts-rate"
              type="range"
              min="0.75"
              max="1.4"
              step="0.02"
              value={settings.voiceRate}
              onChange={(e) => onUpdateSettings({ voiceRate: parseFloat(e.target.value) })}
              className="karen-slider w-full"
            />
          </div>

          {!settings.useNeuralTts && (
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <label htmlFor="tts-pitch" className="text-[#9299A5]">
                  Voice pitch (device TTS)
                </label>
                <span className="font-mono tabular-nums text-[#C5A46D]">
                  {settings.voicePitch.toFixed(2)}
                </span>
              </div>
              <input
                id="tts-pitch"
                type="range"
                min="0.8"
                max="1.3"
                step="0.02"
                value={settings.voicePitch}
                onChange={(e) => onUpdateSettings({ voicePitch: parseFloat(e.target.value) })}
                className="karen-slider w-full"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 border-t border-[#E6E8ED]/8 pt-4">
            <button
              type="button"
              onClick={onSpeakSample}
              className="karen-btn-gold inline-flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold"
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span>Test voice</span>
            </button>

            <button
              type="button"
              onClick={onRepeatLastAnswer}
              disabled={!lastSpokenText}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#E6E8ED]/12 px-3.5 py-2 text-xs font-medium text-[#E6E8ED] hover:border-[#C5A46D]/40 disabled:opacity-40"
              data-testid="voice-repeat-button"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Repeat</span>
            </button>

            {speaking && (
              <>
                <button
                  type="button"
                  onClick={speechPaused ? onResumeSpeaking : onPauseSpeaking}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#E6E8ED]/12 px-3.5 py-2 text-xs font-medium text-[#E6E8ED] hover:border-[#C5A46D]/40"
                >
                  {speechPaused ? (
                    <Play className="h-3.5 w-3.5" />
                  ) : (
                    <Pause className="h-3.5 w-3.5" />
                  )}
                  <span>{speechPaused ? 'Resume' : 'Pause'}</span>
                </button>
                <button
                  type="button"
                  onClick={onStopSpeaking}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#E57373]/35 bg-[#E57373]/10 px-3.5 py-2 text-xs font-medium text-[#F4B4B4] hover:bg-[#E57373]/20"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
