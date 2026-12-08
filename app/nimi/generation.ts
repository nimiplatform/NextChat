import {
  createNimiLocalAppRuntimeScenarioJobClient,
  type NimiLocalAppScenarioJobSpec,
} from "@nimiplatform/sdk/app";
import {
  observeRuntimeImageGenerate,
  observeRuntimeSpeechSynthesize,
} from "@nimiplatform/kit/features/generation/runtime";
import { activeScope } from "./session";
import { NEXTCHAT_SLOT_IDS } from "./slots";

async function generate(
  spec: Extract<
    NimiLocalAppScenarioJobSpec,
    { type: "image-generate" | "speech-synthesize" }
  >,
  cancel?: AbortSignal,
) {
  const scope = activeScope();
  const signal = cancel
    ? AbortSignal.any([cancel, scope.signal])
    : scope.signal;
  signal.throwIfAborted();
  const ai = scope.client.ai;
  const selection = {
    slotId:
      spec.type === "image-generate"
        ? NEXTCHAT_SLOT_IDS.image
        : NEXTCHAT_SLOT_IDS.speech,
  } as const;
  const { job } = await ai.scenarioJobs.submit(spec, { selection });
  const observe =
    spec.type === "image-generate"
      ? observeRuntimeImageGenerate
      : observeRuntimeSpeechSynthesize;
  const result = await observe({
    runtime: {
      ai: createNimiLocalAppRuntimeScenarioJobClient(ai, { selection }),
    },
    jobId: job.jobId,
    signal,
    cancelSignal: signal,
  });
  if (!result.ok) throw result.error;
  signal.throwIfAborted();
  const artifact = result.output.artifacts[0];
  if (!artifact?.artifactId)
    throw new Error("Nimi returned no media for this job.");
  const data = await ai.artifacts.read(artifact.artifactId);
  signal.throwIfAborted();
  return new Blob([Uint8Array.from(data.bytes)], { type: data.mimeType });
}
export async function generateImage(
  params: {
    prompt: string;
    negative_prompt?: string;
    aspect_ratio?: string;
    style?: string;
    seed?: number | string;
    output_format?: "png" | "jpeg" | "webp";
  },
  signal?: AbortSignal,
) {
  const blob = await generate(
    {
      type: "image-generate",
      prompt: params.prompt,
      negativePrompt: params.negative_prompt ?? "",
      aspectRatio: params.aspect_ratio ?? "",
      style: params.style ?? "",
      size: "",
      quality: "",
      outputFormat: params.output_format ?? "",
      ...(params.seed == null || params.seed === ""
        ? {}
        : { seed: Number(params.seed) }),
    },
    signal,
  );
  const mime = params.output_format
    ? "image/" + params.output_format
    : blob.type;
  if (blob.type === mime) return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    return await canvas.convertToBlob({ type: mime });
  } finally {
    bitmap.close();
  }
}
export async function synthesize(text: string, speed: number) {
  const data = await generate({
    type: "speech-synthesize",
    text,
    language: "",
    audioFormat: "",
    ...(speed === 1 ? {} : { speed }),
    emotion: "",
    voiceRef: null,
    timingMode: "none",
    voiceRenderHints: null,
  });
  return data.arrayBuffer();
}
