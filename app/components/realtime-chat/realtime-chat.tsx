import { VoicePrint } from "../voice-print";
import { useEffect, useRef, useState } from "react";
import { createBrowserAgentRealtimeHostMediaPort } from "@nimiplatform/kit/features/agent-realtime";
import { activeScope } from "../../nimi/session";
import { NEXTCHAT_SLOT_IDS } from "../../nimi/slots";
import { useChatStore, createMessage, type ChatMessage } from "../../store";
import { blobDataUrl } from "../../utils/chat";
import { IconButton } from "../button";
import VoiceIcon from "../../icons/voice.svg";
import PowerIcon from "../../icons/power.svg";
import styles from "./realtime-chat.module.scss";

function wav(frames: Uint8Array[], rate: number, channels: number) {
  const size = frames.reduce((n, f) => n + f.byteLength, 0);
  const header = new Uint8Array(44),
    v = new DataView(header.buffer);
  const put = (offset: number, s: string) =>
    header.set(new TextEncoder().encode(s), offset);
  put(0, "RIFF");
  v.setUint32(4, size + 36, true);
  put(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  put(36, "data");
  v.setUint32(40, size, true);
  return new Blob([header, ...frames.map((f) => Uint8Array.from(f))], {
    type: "audio/wav",
  });
}
export function RealtimeChat({
  onClose,
  onStartVoice,
  onPausedVoice,
}: {
  onClose?: () => void;
  onStartVoice?: () => void;
  onPausedVoice?: () => void;
}) {
  const [status, setStatus] = useState("");
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [automatic, setAutomatic] = useState(true);
  const [connected, setConnected] = useState(false);
  const [levels, setLevels] = useState<Uint8Array>();
  const captureActions = useRef<{
    begin: () => Promise<void>;
    end: () => Promise<void>;
  } | null>(null);
  const life = useRef<AbortController | null>(null);
  const stop = () => life.current?.abort();
  useEffect(() => stop, []);
  async function start() {
    setBusy(true);
    setStatus("");
    const local = new AbortController();
    life.current = local;
    let cleanup: (() => Promise<void>) | undefined;
    try {
      const scope = activeScope(),
        signal = AbortSignal.any([scope.signal, local.signal]);
      const ai = scope.client.ai.realtime;
      const store = useChatStore.getState(),
        conversation = store.currentSession();
      const append = (m: ChatMessage) => {
        signal.throwIfAborted();
        store.updateTargetSession(conversation, (s) => {
          s.messages = s.messages.concat(m);
        });
      };
      const media = createBrowserAgentRealtimeHostMediaPort();
      const inputAudio = {
        codec: "pcm-s16le" as const,
        sampleRateHz: 24000,
        channelCount: 1 as const,
        frameDurationMs: 20,
        maximumFrameBytes: 960,
      };
      const opened = await ai.open({
        selection: { slotId: NEXTCHAT_SLOT_IDS.realtime },
        inputAudio,
        audioOutputEnabled: true,
        turnDetection: automatic ? "server-vad" : "manual",
        interactionMode: "owner-controlled",
        initialInstruction: "",
      });
      const session = {
        realtimeSessionId: opened.realtimeSessionId,
        generation: opened.generation,
      };
      let captureStop: (() => Promise<void>) | undefined;
      let cancelEvents: (() => Promise<void>) | undefined;
      cleanup = async () => {
        await Promise.allSettled([
          captureStop?.(),
          cancelEvents?.(),
          media.playback.close(),
          ai.close(session),
        ]);
      };
      signal.throwIfAborted();
      const events = await ai.subscribe(session);
      cancelEvents = () => events.cancel();
      const closeEvents = () => void events.cancel().catch(() => {});
      signal.addEventListener("abort", closeEvents, { once: true });
      const micFrames: Uint8Array[] = [];
      const begin = async () => {
        let ids: { inputTrackId: string; utteranceId: string } | undefined;
        const capture = await media.microphone.beginCapture({
          format: opened.negotiatedInputAudio,
          onFrame: async (f) => {
            signal.throwIfAborted();
            if (!ids) return;
            const result = await ai.appendInput({
              ...session,
              input: {
                type: "audio-frame",
                ...ids,
                frameSequence: f.frameSequence,
                frame: f.frame,
              },
            });
            if (!result.ack.ok) throw new Error(result.ack.reasonCode);
            micFrames.push(f.frame);
            if (Number(f.frameSequence) % 5 === 0) {
              const pcm = new DataView(
                f.frame.buffer,
                f.frame.byteOffset,
                f.frame.byteLength,
              );
              setLevels(
                Uint8Array.from({ length: 32 }, (_, index) =>
                  Math.min(
                    255,
                    Math.abs(
                      pcm.getInt16(
                        2 * Math.floor((index * f.frame.byteLength) / 64),
                        true,
                      ),
                    ) / 128,
                  ),
                ),
              );
            }
          },
          onCaptureEnded: async (reason) => {
            setStatus(reason);
            setRecording(false);
            captureStop = undefined;
            onPausedVoice?.();
          },
        });
        if (capture.status !== "ready") throw new Error(capture.status);
        ids = {
          inputTrackId: capture.capture.inputTrackId,
          utteranceId: capture.capture.utteranceId,
        };
        captureStop = capture.capture.stop;
        if (signal.aborted) {
          await captureStop();
          signal.throwIfAborted();
        }
        setRecording(true);
        onStartVoice?.();
      };
      const end = async () => {
        await captureStop?.();
        captureStop = undefined;
        setRecording(false);
        setLevels(undefined);
        onPausedVoice?.();
        if (!automatic && !signal.aborted) {
          for (const control of ["commit-input", "start-response"] as const) {
            const result = await ai.submitOwnerControl({
              ...session,
              requestId: crypto.randomUUID(),
              control,
            });
            if (!result.ack.ok) throw new Error(result.ack.reasonCode);
          }
        }
      };
      captureActions.current = { begin, end };
      setConnected(true);
      await begin();
      setBusy(false);
      const replies = new Map<
        string,
        {
          message: ChatMessage;
          frames: Uint8Array[];
          rate: number;
          channels: number;
        }
      >();
      const reply = (key: string) => {
        let r = replies.get(key);
        if (!r) {
          r = {
            message: createMessage({ role: "assistant", content: "" }),
            frames: [],
            rate: 24000,
            channels: 1,
          };
          replies.set(key, r);
          append(r.message);
        }
        return r;
      };
      try {
        for await (const { event } of events) {
          signal.throwIfAborted();
          if (event.type === "transcript" && event.final) {
            const frames = micFrames.splice(0);
            append(
              createMessage({
                role: "user",
                content: event.text,
                audio_url: frames.length
                  ? await blobDataUrl(
                      wav(frames, opened.negotiatedInputAudio.sampleRateHz, 1),
                    )
                  : undefined,
              }),
            );
          } else if (event.type === "text-output") {
            const r = reply(event.requestId);
            r.message.content = event.final
              ? event.text
              : String(r.message.content) + event.text;
            store.updateTargetSession(conversation, (s) => {
              s.messages = s.messages.slice();
            });
          } else if (event.type === "audio-frame") {
            const r = reply(event.requestId);
            r.frames.push(event.frame);
            r.rate = event.format.sampleRateHz;
            r.channels = event.format.channelCount;
            await media.playback.writeAudioFrame(event);
          } else if (
            event.type === "output-track" &&
            event.lifecycle !== "active"
          )
            await media.playback.finishOutputTrack({
              ...event,
              lifecycle: event.lifecycle,
            });
          else if (event.type === "request-terminal") {
            const r = replies.get(event.requestId);
            if (r?.frames.length) {
              const url = await blobDataUrl(wav(r.frames, r.rate, r.channels));
              signal.throwIfAborted();
              r.message.audio_url = url;
              store.updateTargetSession(conversation, (s) => {
                s.messages = s.messages.slice();
              });
            }
            replies.delete(event.requestId);
          } else if (
            event.type === "failure" ||
            event.type === "session-terminal"
          ) {
            setStatus(event.reasonCode);
            break;
          }
        }
      } finally {
        signal.removeEventListener("abort", closeEvents);
      }
    } catch (e) {
      if (!local.signal.aborted)
        setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      captureActions.current = null;
      setConnected(false);
      await cleanup?.();
      life.current = null;
      setRecording(false);
      setBusy(false);
      onPausedVoice?.();
    }
  }
  async function toggleCapture() {
    if (!captureActions.current) {
      await start();
      return;
    }
    setBusy(true);
    try {
      await (recording
        ? captureActions.current.end()
        : captureActions.current.begin());
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles["realtime-chat"]}>
      <div className={styles["circle-mic"]}>
        <VoicePrint isActive={recording} frequencies={levels} />
      </div>
      <label>
        <input
          type="checkbox"
          checked={automatic}
          disabled={busy || connected}
          onChange={(e) => setAutomatic(e.target.checked)}
        />
        Automatic turn detection
      </label>
      <div className={styles["bottom-icons"]}>
        <IconButton
          icon={<VoiceIcon />}
          text={recording ? "Stop microphone" : "Start microphone"}
          onClick={() => void toggleCapture()}
          disabled={busy}
        />
        <span role="status">{status}</span>
        <IconButton
          icon={<PowerIcon />}
          aria="Close voice chat"
          onClick={() => {
            stop();
            onClose?.();
          }}
        />
      </div>
    </div>
  );
}
