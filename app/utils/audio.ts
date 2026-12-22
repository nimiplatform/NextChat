type TTSPlayer = {
  init: () => void;
  play: (audioBuffer: ArrayBuffer, onended: () => void | null) => Promise<void>;
  stop: () => void;
};

export function createTTSPlayer(): TTSPlayer {
  let audioContext: AudioContext | null = null;
  let audioBufferSourceNode: AudioBufferSourceNode | null = null;

  const stop = () => {
    if (audioBufferSourceNode) {
      audioBufferSourceNode.onended = null;
      try {
        audioBufferSourceNode.stop();
      } catch {
        // Source may not have started or may already have ended.
      }
      audioBufferSourceNode.disconnect();
      audioBufferSourceNode = null;
    }
    if (audioContext) {
      const ctx = audioContext;
      audioContext = null;
      if (ctx.state !== "closed") {
        void ctx.close().catch(() => {});
      }
    }
  };

  const init = () => {
    stop();
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    void audioContext.suspend().catch(() => {});
  };

  const play = async (
    audioBuffer: ArrayBuffer,
    onended: () => void | null,
  ) => {
    const ctx = audioContext;
    if (!ctx) return;
    if (audioBufferSourceNode) {
      audioBufferSourceNode.onended = null;
      try {
        audioBufferSourceNode.stop();
      } catch {
        // Ignore already-stopped source.
      }
      audioBufferSourceNode.disconnect();
      audioBufferSourceNode = null;
    }

    const buffer = await ctx.decodeAudioData(audioBuffer);
    if (audioContext !== ctx) return;
    const source = ctx.createBufferSource();
    audioBufferSourceNode = source;
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      if (audioBufferSourceNode === source) {
        source.disconnect();
        audioBufferSourceNode = null;
      }
      if (audioContext === ctx) {
        audioContext = null;
        if (ctx.state !== "closed") {
          void ctx.close().catch(() => {});
        }
      }
      onended?.();
    };
    await ctx.resume();
    if (audioContext !== ctx || audioBufferSourceNode !== source) return;
    source.start();
  };

  return { init, play, stop };
}
