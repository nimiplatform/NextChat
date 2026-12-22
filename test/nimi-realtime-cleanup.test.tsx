import { jest } from "@jest/globals";
import type { NimiAppSession } from "@nimiplatform/app-shell";

const createDeferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

let mediaPortFactory: () => unknown = () => {
  throw new Error("mediaPortFactory not configured");
};

jest.unstable_mockModule("@nimiplatform/kit/features/agent-realtime", () => ({
  createBrowserAgentRealtimeHostMediaPort: () => mediaPortFactory(),
}));
jest.unstable_mockModule("../app/icons/voice.svg", () => ({
  default: () => null,
}));
jest.unstable_mockModule("../app/icons/power.svg", () => ({
  default: () => null,
}));

jest
  .spyOn(HTMLCanvasElement.prototype, "getContext")
  .mockImplementation(() => null);

const { fireEvent, render, waitFor } = await import("@testing-library/react");
const { bindSession } = await import("../app/nimi/session");
const { RealtimeChat } = await import(
  "../app/components/realtime-chat/realtime-chat"
);

afterEach(() => {
  bindSession(null);
});

test("session disconnect during active capture and pending output playback immediately releases mic, playback, events, and realtime session", async () => {
  const captureStop = jest.fn(async () => {});
  let resolveDrained!: () => void;
  const playbackClose = jest.fn(async () => {
    resolveDrained?.();
  });
  const finishOutputTrack = jest.fn(
    () =>
      new Promise<void>((resolve) => {
        resolveDrained = resolve;
      }),
  );

  mediaPortFactory = () => ({
    microphone: {
      beginCapture: jest.fn(async () => ({
        status: "ready",
        capture: {
          inputTrackId: "in-1",
          utteranceId: "utt-1",
          stop: captureStop,
        },
      })),
    },
    playback: {
      writeAudioFrame: jest.fn(async () => {}),
      finishOutputTrack,
      interruptOutputTrack: jest.fn(async () => {}),
      close: playbackClose,
    },
  });

  const lifetime = new AbortController();
  const streamEnd = createDeferred<void>();
  const eventsCancel = jest.fn(async () => {
    streamEnd.resolve();
  });
  const aiClose = jest.fn(async () => {});
  const stream = {
    cancel: eventsCancel,
    async *[Symbol.asyncIterator]() {
      yield {
        event: {
          type: "output-track",
          outputTrackId: "out-1",
          lifecycle: "completed",
        },
      };
      await streamEnd.promise;
    },
  };
  const scope = {
    signal: lifetime.signal,
    client: {
      ai: {
        realtime: {
          open: jest.fn(async () => ({
            realtimeSessionId: "rt-1",
            generation: "1",
            negotiatedInputAudio: {
              codec: "pcm-s16le",
              sampleRateHz: 24000,
              channelCount: 1,
              frameDurationMs: 20,
              maximumFrameBytes: 960,
            },
          })),
          subscribe: jest.fn(async () => stream),
          appendInput: jest.fn(async () => ({ ack: { ok: true } })),
          submitOwnerControl: jest.fn(async () => ({ ack: { ok: true } })),
          close: aiClose,
        },
      },
    },
  };

  bindSession({
    account: { kind: "app-session" },
    getSnapshot: () => ({ runtime: { status: "connected", scope } }),
  } as unknown as NimiAppSession);

  const onPausedVoice = jest.fn();
  const { getByRole, unmount } = render(
    <RealtimeChat onPausedVoice={onPausedVoice} />,
  );

  fireEvent.click(getByRole("button", { name: /Start microphone/i }));

  await waitFor(() => {
    expect(finishOutputTrack).toHaveBeenCalledTimes(1);
  });

  // Trigger session disconnect while audio playback is draining & mic is live
  lifetime.abort();

  await waitFor(() => {
    expect(captureStop).toHaveBeenCalledTimes(1);
    expect(playbackClose).toHaveBeenCalled();
    expect(eventsCancel).toHaveBeenCalled();
    expect(aiClose).toHaveBeenCalledWith({
      realtimeSessionId: "rt-1",
      generation: "1",
    });
  });

  expect(onPausedVoice).toHaveBeenCalled();
  unmount();
});

test("session disconnect while getUserMedia/beginCapture is in-flight stops the late capture immediately", async () => {
  const captureStop = jest.fn(async () => {});
  const playbackClose = jest.fn(async () => {});
  const pendingCapture = createDeferred<{
    status: "ready";
    capture: {
      inputTrackId: string;
      utteranceId: string;
      stop: () => Promise<void>;
    };
  }>();

  mediaPortFactory = () => ({
    microphone: {
      beginCapture: jest.fn(() => pendingCapture.promise),
    },
    playback: {
      writeAudioFrame: jest.fn(async () => {}),
      finishOutputTrack: jest.fn(async () => {}),
      interruptOutputTrack: jest.fn(async () => {}),
      close: playbackClose,
    },
  });

  const lifetime = new AbortController();
  const eventsCancel = jest.fn(async () => {});
  const aiClose = jest.fn(async () => {});
  const scope = {
    signal: lifetime.signal,
    client: {
      ai: {
        realtime: {
          open: jest.fn(async () => ({
            realtimeSessionId: "rt-2",
            generation: "1",
            negotiatedInputAudio: {
              codec: "pcm-s16le",
              sampleRateHz: 24000,
              channelCount: 1,
              frameDurationMs: 20,
              maximumFrameBytes: 960,
            },
          })),
          subscribe: jest.fn(async () => ({
            cancel: eventsCancel,
            async *[Symbol.asyncIterator]() {},
          })),
          appendInput: jest.fn(async () => ({ ack: { ok: true } })),
          submitOwnerControl: jest.fn(async () => ({ ack: { ok: true } })),
          close: aiClose,
        },
      },
    },
  };

  bindSession({
    account: { kind: "app-session" },
    getSnapshot: () => ({ runtime: { status: "connected", scope } }),
  } as unknown as NimiAppSession);

  const { getByRole, unmount } = render(<RealtimeChat />);
  fireEvent.click(getByRole("button", { name: /Start microphone/i }));

  await waitFor(() => {
    expect(scope.client.ai.realtime.subscribe).toHaveBeenCalledTimes(1);
  });

  // Disconnect before beginCapture resolves
  lifetime.abort();
  pendingCapture.resolve({
    status: "ready",
    capture: {
      inputTrackId: "in-late",
      utteranceId: "utt-late",
      stop: captureStop,
    },
  });

  await waitFor(() => {
    expect(captureStop).toHaveBeenCalledTimes(1);
    expect(playbackClose).toHaveBeenCalled();
    expect(aiClose).toHaveBeenCalledWith({
      realtimeSessionId: "rt-2",
      generation: "1",
    });
  });

  unmount();
});

test("closing voice chat releases active microphone and playback cleanly", async () => {
  const captureStop = jest.fn(async () => {});
  const playbackClose = jest.fn(async () => {});
  const streamEnd = createDeferred<void>();
  const eventsCancel = jest.fn(async () => {
    streamEnd.resolve();
  });
  const aiClose = jest.fn(async () => {});

  mediaPortFactory = () => ({
    microphone: {
      beginCapture: jest.fn(async () => ({
        status: "ready",
        capture: {
          inputTrackId: "in-3",
          utteranceId: "utt-3",
          stop: captureStop,
        },
      })),
    },
    playback: {
      writeAudioFrame: jest.fn(async () => {}),
      finishOutputTrack: jest.fn(async () => {}),
      interruptOutputTrack: jest.fn(async () => {}),
      close: playbackClose,
    },
  });

  const scope = {
    signal: new AbortController().signal,
    client: {
      ai: {
        realtime: {
          open: jest.fn(async () => ({
            realtimeSessionId: "rt-3",
            generation: "1",
            negotiatedInputAudio: {
              codec: "pcm-s16le",
              sampleRateHz: 24000,
              channelCount: 1,
              frameDurationMs: 20,
              maximumFrameBytes: 960,
            },
          })),
          subscribe: jest.fn(async () => ({
            cancel: eventsCancel,
            async *[Symbol.asyncIterator]() {
              await streamEnd.promise;
            },
          })),
          appendInput: jest.fn(async () => ({ ack: { ok: true } })),
          submitOwnerControl: jest.fn(async () => ({ ack: { ok: true } })),
          close: aiClose,
        },
      },
    },
  };

  bindSession({
    account: { kind: "app-session" },
    getSnapshot: () => ({ runtime: { status: "connected", scope } }),
  } as unknown as NimiAppSession);

  const onClose = jest.fn();
  const { getByRole, unmount } = render(<RealtimeChat onClose={onClose} />);
  fireEvent.click(getByRole("button", { name: /Start microphone/i }));

  await waitFor(() => {
    expect(getByRole("button", { name: /Stop microphone/i })).toBeTruthy();
  });

  fireEvent.click(getByRole("button", { name: /Close voice chat/i }));

  await waitFor(() => {
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(captureStop).toHaveBeenCalledTimes(1);
    expect(playbackClose).toHaveBeenCalled();
    expect(eventsCancel).toHaveBeenCalled();
    expect(aiClose).toHaveBeenCalledWith({
      realtimeSessionId: "rt-3",
      generation: "1",
    });
  });

  unmount();
});

test("createTTSPlayer closes AudioContext on repeated init, natural completion, and stop", async () => {
  const contexts: Array<{
    state: string;
    close: ReturnType<typeof jest.fn>;
    suspend: ReturnType<typeof jest.fn>;
    resume: ReturnType<typeof jest.fn>;
    decodeAudioData: ReturnType<typeof jest.fn>;
    createBufferSource: ReturnType<typeof jest.fn>;
    lastSource?: {
      onended: (() => void) | null;
      stop: ReturnType<typeof jest.fn>;
      disconnect: ReturnType<typeof jest.fn>;
      start: ReturnType<typeof jest.fn>;
      connect: ReturnType<typeof jest.fn>;
    };
  }> = [];

  class FakeAudioContext {
    state = "running";
    destination = {};
    close = jest.fn(async () => {
      this.state = "closed";
    });
    suspend = jest.fn(async () => {
      this.state = "suspended";
    });
    resume = jest.fn(async () => {
      this.state = "running";
    });
    decodeAudioData = jest.fn(async () => ({ duration: 1 }));
    lastSource?: {
      onended: (() => void) | null;
      stop: ReturnType<typeof jest.fn>;
      disconnect: ReturnType<typeof jest.fn>;
      start: ReturnType<typeof jest.fn>;
      connect: ReturnType<typeof jest.fn>;
    };
    createBufferSource = jest.fn(() => {
      const source = {
        buffer: null,
        onended: null as (() => void) | null,
        connect: jest.fn(),
        start: jest.fn(),
        stop: jest.fn(),
        disconnect: jest.fn(),
      };
      this.lastSource = source;
      return source;
    });
    constructor() {
      contexts.push(this);
    }
  }

  const original = window.AudioContext;
  (window as any).AudioContext = FakeAudioContext;
  try {
    const { createTTSPlayer } = await import("../app/utils/audio");
    const player = createTTSPlayer();

    player.init();
    expect(contexts).toHaveLength(1);

    // Repeated init closes the previous AudioContext
    player.init();
    expect(contexts).toHaveLength(2);
    expect(contexts[0].close).toHaveBeenCalledTimes(1);

    const onended = jest.fn();
    await player.play(new ArrayBuffer(8), onended);
    expect(contexts[1].lastSource?.start).toHaveBeenCalledTimes(1);

    // Natural playback end closes AudioContext and invokes callback
    contexts[1].lastSource?.onended?.();
    expect(contexts[1].lastSource?.disconnect).toHaveBeenCalledTimes(1);
    expect(contexts[1].close).toHaveBeenCalledTimes(1);
    expect(onended).toHaveBeenCalledTimes(1);

    // Explicit stop closes active source and AudioContext
    player.init();
    await player.play(new ArrayBuffer(8), jest.fn());
    player.stop();
    expect(contexts[2].lastSource?.stop).toHaveBeenCalledTimes(1);
    expect(contexts[2].lastSource?.disconnect).toHaveBeenCalledTimes(1);
    expect(contexts[2].close).toHaveBeenCalledTimes(1);
  } finally {
    window.AudioContext = original;
  }
});
