import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient, ApiClientError } from "../services/api";

export type BrowserVoiceState =
  | "inactive"
  | "connecting"
  | "listening"
  | "processing"
  | "speaking"
  | "permission_denied"
  | "error"
  | "ended";

export type VoiceTransportMode = "ws" | "http";

export interface UseBrowserVoiceOptions {
  conversationToken: string | undefined;
  onTurnComplete?: () => void;
}

const MAX_HTTP_RECORDING_MS = 25_000;

function downsampleToInt16Base64(
  input: Float32Array,
  inputRate: number,
  targetRate: number,
): string {
  const ratio = inputRate / targetRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const pcm16 = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += input[j] ?? 0;
      count += 1;
    }
    const sample = Math.max(-1, Math.min(1, count > 0 ? sum / count : (input[start] ?? 0)));
    pcm16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }

  const bytes = new Uint8Array(pcm16.buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "audio/webm";
}

function buildVoiceWsUrl(token: string): string {
  const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";
  if (apiBase) {
    const url = new URL("/api/v1/voice/browser-stream", apiBase);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("token", token);
    return url.toString();
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/api/v1/voice/browser-stream?token=${encodeURIComponent(token)}`;
}

function defaultVoiceMode(): VoiceTransportMode {
  return import.meta.env.VITE_VOICE_MODE === "http" ? "http" : "ws";
}

export function useBrowserVoiceChat({ conversationToken, onTurnComplete }: UseBrowserVoiceOptions) {
  const [state, setState] = useState<BrowserVoiceState>("inactive");
  const [transportMode, setTransportMode] = useState<VoiceTransportMode>(defaultVoiceMode);
  const [partialTranscript, setPartialTranscript] = useState("");
  const [finalTranscript, setFinalTranscript] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const wsReadyRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const playbackRef = useRef<AudioBufferSourceNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recorderMimeRef = useRef<string>("audio/webm");
  const recorderCancelRef = useRef<boolean>(false);
  const maxRecordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeHttpTurnRef = useRef<number>(0);
  const targetSampleRateRef = useRef<number>(8000);
  const recordingRef = useRef<boolean>(false);
  const transportModeRef = useRef<VoiceTransportMode>(defaultVoiceMode());
  const onTurnCompleteRef = useRef(onTurnComplete);
  onTurnCompleteRef.current = onTurnComplete;

  const stopPlaybackOnly = useCallback(() => {
    if (playbackRef.current) {
      try {
        playbackRef.current.stop();
        playbackRef.current.disconnect();
      } catch {
        // already stopped
      }
      playbackRef.current = null;
    }
  }, []);

  const clearRecordTimer = useCallback(() => {
    if (maxRecordTimerRef.current) {
      clearTimeout(maxRecordTimerRef.current);
      maxRecordTimerRef.current = null;
    }
  }, []);

  const releaseMediaResources = useCallback(() => {
    recordingRef.current = false;
    setIsRecording(false);
    clearRecordTimer();
    stopPlaybackOnly();
    if (recorderRef.current) {
      recorderCancelRef.current = true;
      if (recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      recorderRef.current = null;
    }
    recordedChunksRef.current = [];
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
  }, [clearRecordTimer, stopPlaybackOnly]);

  const stopSession = useCallback(
    (nextState: BrowserVoiceState = "ended") => {
      activeHttpTurnRef.current += 1;
      wsReadyRef.current = false;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: "stop_session" }));
        } catch {
          // ignore
        }
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      releaseMediaResources();
      setPartialTranscript("");
      setState(nextState);
    },
    [releaseMediaResources],
  );

  const playWavBase64 = useCallback(
    async (base64Wav: string, afterEndState?: BrowserVoiceState) => {
      try {
        stopPlaybackOnly();
        const ctx = audioCtxRef.current ?? new AudioContext();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") {
          await ctx.resume();
        }
        const wavBuffer = base64ToArrayBuffer(base64Wav);
        const decoded = await ctx.decodeAudioData(wavBuffer);
        const source = ctx.createBufferSource();
        source.buffer = decoded;
        source.connect(ctx.destination);
        playbackRef.current = source;
        setState("speaking");

        source.onended = () => {
          playbackRef.current = null;
          if (afterEndState) {
            setState(afterEndState);
          } else if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            setState(recordingRef.current ? "listening" : "ended");
          } else {
            setState("ended");
          }
        };
        source.start(0);
      } catch {
        setTtsNotice("Audio playback was blocked or failed — you can read the reply above.");
        setState(afterEndState ?? (recordingRef.current ? "listening" : "ended"));
      }
    },
    [stopPlaybackOnly],
  );

  const uploadRecordedTurn = useCallback(
    async (blob: Blob, mimeType: string) => {
      if (!conversationToken) return;
      const myTurn = activeHttpTurnRef.current + 1;
      activeHttpTurnRef.current = myTurn;
      setState("processing");
      setErrorMessage(null);

      try {
        const audioBase64 = await blobToBase64(blob);
        const res = await apiClient.submitVoiceTurn(conversationToken, {
          audioBase64,
          mimeType,
        });
        if (activeHttpTurnRef.current !== myTurn) return;

        if (res.noSpeech || !res.transcript) {
          setTtsNotice("Didn't catch any speech — tap Speak again or type below.");
          setState("ended");
          return;
        }

        setFinalTranscript(res.transcript);
        onTurnCompleteRef.current?.();

        if (res.pausedForHuman) {
          setTtsNotice("Escalated to a support specialist — voice AI is paused.");
          setState("ended");
          return;
        }

        if (res.ttsAudioBase64) {
          setTtsNotice(null);
          await playWavBase64(res.ttsAudioBase64, "ended");
          return;
        }

        if (res.ttsUnavailableReason) {
          setTtsNotice(
            res.ttsUnavailableReason === "TAMIL_SPEAKER_NOT_CONFIGURED"
              ? "Voice speaker for Tamil is not configured yet — showing your Tamil reply in text."
              : "Spoken playback is unavailable right now — showing reply in text.",
          );
        }
        setState("ended");
      } catch (err) {
        if (activeHttpTurnRef.current !== myTurn) return;
        const message =
          err instanceof ApiClientError
            ? err.message
            : "Voice turn failed. Please retry or continue in text chat.";
        setErrorMessage(message);
        setState("error");
      }
    },
    [conversationToken, playWavBase64],
  );

  const startHttpRecording = useCallback(
    (stream: MediaStream) => {
      if (typeof MediaRecorder === "undefined") {
        setState("error");
        setErrorMessage("Your browser does not support audio recording. Please use text chat.");
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      transportModeRef.current = "http";
      setTransportMode("http");
      recorderCancelRef.current = false;
      recordedChunksRef.current = [];
      const mimeType = pickSupportedAudioMime();
      recorderMimeRef.current = mimeType;

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { mimeType });
      } catch {
        recorder = new MediaRecorder(stream);
        recorderMimeRef.current = recorder.mimeType || "audio/webm";
      }
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        clearRecordTimer();
        recorderRef.current = null;
        recordingRef.current = false;
        setIsRecording(false);
        for (const track of stream.getTracks()) {
          track.stop();
        }
        if (streamRef.current === stream) {
          streamRef.current = null;
        }
        const cancelled = recorderCancelRef.current;
        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];
        if (cancelled || chunks.length === 0) {
          return;
        }
        const blob = new Blob(chunks, { type: recorderMimeRef.current });
        void uploadRecordedTurn(blob, recorderMimeRef.current);
      };

      recorder.start(250);
      recordingRef.current = true;
      setIsRecording(true);
      setState("listening");

      // Stay comfortably within Sarvam saaras:v4 REST 30s limit & Vercel 4.5MB payload limit
      clearRecordTimer();
      maxRecordTimerRef.current = setTimeout(() => {
        if (recorderRef.current && recorderRef.current.state === "recording") {
          recorderRef.current.stop();
        }
      }, MAX_HTTP_RECORDING_MS);
    },
    [clearRecordTimer, uploadRecordedTurn],
  );

  const startSession = useCallback(async () => {
    if (!conversationToken) return;
    setErrorMessage(null);
    setTtsNotice(null);
    setPartialTranscript("");
    setFinalTranscript("");
    setState("connecting");

    if (!navigator.mediaDevices?.getUserMedia) {
      setState("error");
      setErrorMessage("Your browser does not support microphone capture. Please use text chat.");
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setState("permission_denied");
        setErrorMessage(
          "Microphone access was denied. Enable microphone permission in your browser settings or continue in text chat.",
        );
      } else {
        setState("error");
        setErrorMessage("Could not access your microphone. Please check your device and retry.");
      }
      return;
    }

    streamRef.current = stream;

    // Explicit HTTP turn mode (Vercel serverless) skips WebSocket handshake immediately
    if (transportModeRef.current === "http") {
      startHttpRecording(stream);
      return;
    }

    wsReadyRef.current = false;
    let fellBackToHttp = false;
    const fallbackToHttpTurn = () => {
      if (fellBackToHttp || wsReadyRef.current) return;
      fellBackToHttp = true;
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      startHttpRecording(stream);
    };

    const ws = new WebSocket(buildVoiceWsUrl(conversationToken));
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (msg.type === "ready") {
          wsReadyRef.current = true;
          targetSampleRateRef.current = msg.sampleRate === 16000 ? 16000 : 8000;
          const ctx = new AudioContext();
          audioCtxRef.current = ctx;
          const micSource = ctx.createMediaStreamSource(stream);
          const processor = ctx.createScriptProcessor(4096, 1, 1);
          sourceNodeRef.current = micSource;
          processorRef.current = processor;

          processor.onaudioprocess = (audioEvent) => {
            if (!recordingRef.current || ws.readyState !== WebSocket.OPEN) return;
            const channel = audioEvent.inputBuffer.getChannelData(0);
            const encoded = downsampleToInt16Base64(
              channel,
              ctx.sampleRate,
              targetSampleRateRef.current,
            );
            ws.send(JSON.stringify({ type: "audio", data: encoded }));
          };

          micSource.connect(processor);
          processor.connect(ctx.destination);
          recordingRef.current = true;
          setIsRecording(true);
          setState(msg.sttConnected ? "listening" : "error");
        } else if (msg.type === "transcript") {
          if (msg.kind === "partial") {
            setPartialTranscript(String(msg.text ?? ""));
          } else {
            setPartialTranscript("");
            setFinalTranscript(String(msg.text ?? ""));
          }
        } else if (msg.type === "processing") {
          setState("processing");
        } else if (msg.type === "assistant_reply") {
          onTurnCompleteRef.current?.();
          if (msg.pausedForHuman) {
            setTtsNotice("Escalated to a support specialist — voice AI is paused.");
            setState("listening");
          }
        } else if (msg.type === "tts_audio" && typeof msg.data === "string") {
          setTtsNotice(null);
          void playWavBase64(msg.data);
        } else if (msg.type === "tts_unavailable") {
          const reason = String(msg.reason ?? "");
          setTtsNotice(
            reason === "TAMIL_SPEAKER_NOT_CONFIGURED"
              ? "Voice speaker for Tamil is not configured yet — showing your Tamil reply in text."
              : "Spoken playback is unavailable right now — showing reply in text.",
          );
          setState(recordingRef.current ? "listening" : "ended");
        } else if (msg.type === "error") {
          setErrorMessage(String(msg.message ?? "Voice connection issue."));
          if (
            msg.code === "STT_UNAVAILABLE" ||
            msg.code === "STT_STREAM_ERROR" ||
            msg.code === "CONVERSATION_NOT_FOUND"
          ) {
            setState("error");
          }
        } else if (msg.type === "session_ended") {
          releaseMediaResources();
          setState("ended");
        }
      } catch {
        // ignore malformed frame
      }
    };

    ws.onerror = () => {
      // On stateless serverless hosts (e.g. Vercel), WS upgrade is unsupported -> auto-fallback to HTTP turn mode
      if (!wsReadyRef.current) {
        fallbackToHttpTurn();
        return;
      }
      setErrorMessage("Voice connection failed. Please retry or continue with text chat.");
      setState("error");
      releaseMediaResources();
    };

    ws.onclose = () => {
      if (!wsReadyRef.current && !fellBackToHttp && streamRef.current === stream) {
        fallbackToHttpTurn();
        return;
      }
      wsRef.current = null;
      if (!fellBackToHttp) {
        releaseMediaResources();
        setState((prev) => (prev === "error" || prev === "permission_denied" ? prev : "ended"));
      }
    };
  }, [conversationToken, playWavBase64, releaseMediaResources, startHttpRecording]);

  const sendRecordedUtterance = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderCancelRef.current = false;
      recorderRef.current.stop();
    }
  }, []);

  const toggleRecording = useCallback(() => {
    if (transportModeRef.current === "http") {
      sendRecordedUtterance();
      return;
    }
    const next = !recordingRef.current;
    recordingRef.current = next;
    setIsRecording(next);
    setState(next ? "listening" : "inactive");
  }, [sendRecordedUtterance]);

  const cancelUtterance = useCallback(() => {
    setPartialTranscript("");
    setFinalTranscript("");
    if (transportModeRef.current === "http") {
      activeHttpTurnRef.current += 1;
      recorderCancelRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      } else {
        releaseMediaResources();
      }
      setState("ended");
      return;
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "cancel" }));
    }
    setState(recordingRef.current ? "listening" : "inactive");
  }, [releaseMediaResources]);

  const interruptAi = useCallback(() => {
    activeHttpTurnRef.current += 1;
    stopPlaybackOnly();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "interrupt" }));
    }
    setState(recordingRef.current ? "listening" : "ended");
  }, [stopPlaybackOnly]);

  // Guaranteed cleanup on unmount / refresh (skip idle React StrictMode remounts)
  useEffect(() => {
    return () => {
      if (wsRef.current || streamRef.current || recorderRef.current) {
        stopSession("ended");
      }
    };
  }, [stopSession]);

  return {
    state,
    transportMode,
    isRecording,
    partialTranscript,
    finalTranscript,
    errorMessage,
    ttsNotice,
    startSession,
    stopSession,
    toggleRecording,
    sendRecordedUtterance,
    cancelUtterance,
    interruptAi,
  };
}
