import type {
  NimiAIConfigEffectiveSelection,
  NimiImageCapabilityProfile,
} from "@nimiplatform/sdk/ai";
import {
  createNimiLocalAppRuntimeScenarioJobClient,
  type NimiLocalAppImageGenerateSpec,
  type NimiLocalAppScenarioJobSpec,
} from "@nimiplatform/sdk/app";
import type { NimiAppScope } from "@nimiplatform/app-shell";
import {
  observeRuntimeImageGenerate,
  observeRuntimeSpeechSynthesize,
} from "@nimiplatform/kit/features/generation/runtime";
import { activeScope } from "./session";
import { NEXTCHAT_SLOT_IDS } from "./slots";

export type ImageGenerateParams = {
  prompt: string;
  negative_prompt?: string;
  aspect_ratio?: string;
  style?: string;
  quality?: string;
  seed?: number | string;
  output_format?: "png" | "jpeg" | "webp";
};

type ImageOutputFormat = "" | "png" | "jpeg" | "webp" | "gif" | "svg";
const VALID_OUTPUT_FORMATS = new Set<ImageOutputFormat>([
  "png",
  "jpeg",
  "webp",
  "gif",
  "svg",
]);
const ALIGNED_LONG_SIDE = 1024;
const DIMENSION_ALIGNMENT = 64;
const MAX_DIMENSION = 4096;

function parseRatioPair(
  value: string,
  separator: ":" | "x",
): [number, number] | undefined {
  const match =
    separator === ":"
      ? /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(value)
      : /^\s*(\d+)\s*[xX]\s*(\d+)\s*$/.exec(value);
  if (!match) return undefined;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined;
  }
  return [width, height];
}

function clampAlignedDimension(value: number): number {
  const rounded =
    Math.round(value / DIMENSION_ALIGNMENT) * DIMENSION_ALIGNMENT;
  return Math.min(MAX_DIMENSION, Math.max(DIMENSION_ALIGNMENT, rounded));
}

function aspectRatioToAlignedSize(aspectRatio: string): string | undefined {
  const pair = parseRatioPair(aspectRatio, ":");
  if (!pair) return undefined;
  const [rw, rh] = pair;
  if (rw >= rh) {
    return `${ALIGNED_LONG_SIDE}x${clampAlignedDimension((ALIGNED_LONG_SIDE * rh) / rw)}`;
  }
  return `${clampAlignedDimension((ALIGNED_LONG_SIDE * rw) / rh)}x${ALIGNED_LONG_SIDE}`;
}

function closestByRatio(
  targetRatio: number,
  candidates: readonly string[],
  separator: ":" | "x",
): string | undefined {
  let best: string | undefined;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const pair = parseRatioPair(candidate, separator);
    if (!pair) continue;
    const diff = Math.abs(Math.log(pair[0] / pair[1] / targetRatio));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return best;
}

function asImageOutputFormat(value: string): ImageOutputFormat {
  const normalized = value.trim().toLowerCase();
  const canonical = normalized === "jpg" ? "jpeg" : normalized;
  return VALID_OUTPUT_FORMATS.has(canonical as ImageOutputFormat)
    ? (canonical as ImageOutputFormat)
    : "";
}

function getImageCapabilityProfile(
  selection: NimiAIConfigEffectiveSelection | undefined,
): NimiImageCapabilityProfile | undefined {
  const profile =
    selection?.capabilityProfile ??
    (selection?.resource?.oneofKind === "local"
      ? selection.resource.local.capabilityProfile
      : selection?.resource?.oneofKind === "cloud"
        ? selection.resource.cloud.target.capabilityProfile
        : selection?.resource?.oneofKind === "external"
          ? selection.resource.external.target.capabilityProfile
          : undefined);
  return profile?.detail?.oneofKind === "image"
    ? profile.detail.image
    : undefined;
}

function isLocalImageRoute(
  selection: NimiAIConfigEffectiveSelection | undefined,
  imageProfile: NimiImageCapabilityProfile | undefined,
): boolean {
  const kind = selection?.resource?.oneofKind;
  if (kind === "local" || kind === "external") return true;
  if (kind === "cloud") return false;
  if (!imageProfile) return false;
  return (
    imageProfile.supportedAspectRatios.length === 0 &&
    imageProfile.supportedOutputFormats.length === 1 &&
    imageProfile.supportedOutputFormats[0]?.trim().toLowerCase() === "png"
  );
}

function appendStyleToPrompt(prompt: string, style: string): string {
  const trimmedPrompt = prompt.trim();
  const label = style.trim().replace(/[-_]+/g, " ");
  if (!label) return prompt;
  const suffix = `${label} style`;
  return trimmedPrompt ? `${trimmedPrompt}, ${suffix}` : suffix;
}

function resolveOutputFormat(
  requested: string | undefined,
  supportedOutputFormats: readonly string[] | undefined,
  localRoute: boolean,
): ImageOutputFormat {
  const format = asImageOutputFormat(requested ?? "");
  if (!format) return "";
  if (supportedOutputFormats && supportedOutputFormats.length > 0) {
    const supported = supportedOutputFormats
      .map(asImageOutputFormat)
      .filter((item): item is Exclude<ImageOutputFormat, ""> => item !== "");
    if (supported.length > 0) {
      if (supported.includes(format)) return format;
      return (
        (["png", "jpeg", "webp"] as const).find((item) =>
          supported.includes(item),
        ) ??
        supported[0] ??
        ""
      );
    }
  }
  if (localRoute && format !== "png") return "png";
  return format;
}

export function buildImageGenerateSpec(
  params: ImageGenerateParams,
  selection?: NimiAIConfigEffectiveSelection,
): NimiLocalAppImageGenerateSpec {
  const imageProfile = getImageCapabilityProfile(selection);
  const localRoute = isLocalImageRoute(selection, imageProfile);

  const requestedStyle = params.style?.trim() ?? "";
  const requestedQuality = params.quality?.trim() ?? "";
  const prompt =
    requestedStyle && localRoute
      ? appendStyleToPrompt(params.prompt, requestedStyle)
      : params.prompt;
  const style = localRoute ? "" : requestedStyle;
  const quality = localRoute ? "" : requestedQuality;

  let aspectRatio = "";
  let size = "";
  const requestedAspectRatio = params.aspect_ratio?.trim() ?? "";
  if (requestedAspectRatio) {
    const parsedRatio = parseRatioPair(requestedAspectRatio, ":");
    if (imageProfile) {
      if (imageProfile.supportedAspectRatios.includes(requestedAspectRatio)) {
        aspectRatio = requestedAspectRatio;
      } else {
        const matchedSize = parsedRatio
          ? closestByRatio(
              parsedRatio[0] / parsedRatio[1],
              imageProfile.supportedSizes,
              "x",
            )
          : undefined;
        if (matchedSize) {
          size = matchedSize;
        } else if (imageProfile.supportedSizes.length === 0) {
          size = aspectRatioToAlignedSize(requestedAspectRatio) ?? "";
        } else if (
          parsedRatio &&
          imageProfile.supportedAspectRatios.length > 0
        ) {
          aspectRatio =
            closestByRatio(
              parsedRatio[0] / parsedRatio[1],
              imageProfile.supportedAspectRatios,
              ":",
            ) ?? "";
        }
      }
    } else if (localRoute) {
      size = aspectRatioToAlignedSize(requestedAspectRatio) ?? "";
    } else {
      aspectRatio = requestedAspectRatio;
    }
  }

  const requestedNegative = params.negative_prompt?.trim() ?? "";
  const negativePrompt =
    requestedNegative && imageProfile?.supportsNegativePrompt !== false
      ? requestedNegative
      : "";

  const outputFormat = resolveOutputFormat(
    params.output_format,
    imageProfile?.supportedOutputFormats,
    localRoute,
  );

  const parsedSeed =
    params.seed == null || params.seed === "" ? Number.NaN : Number(params.seed);

  return {
    type: "image-generate",
    prompt,
    negativePrompt,
    aspectRatio,
    style,
    size,
    quality,
    outputFormat,
    ...(Number.isFinite(parsedSeed) && imageProfile?.supportsSeed !== false
      ? { seed: parsedSeed }
      : {}),
  };
}

async function readImageSelection(
  client: NimiAppScope["client"],
  signal: AbortSignal,
): Promise<NimiAIConfigEffectiveSelection | undefined> {
  if (!client.aiConfig?.get) return undefined;
  try {
    const snapshot = await client.aiConfig.get({
      slotId: NEXTCHAT_SLOT_IDS.image,
    });
    signal.throwIfAborted();
    return snapshot.effectiveSelections.find(
      (item) => item.capabilityContract === "image.generate",
    );
  } catch (error) {
    if (signal.aborted) throw error;
    return undefined;
  }
}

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
  params: ImageGenerateParams,
  signal?: AbortSignal,
) {
  const scope = activeScope();
  const effectiveSignal = signal
    ? AbortSignal.any([signal, scope.signal])
    : scope.signal;
  effectiveSignal.throwIfAborted();
  const selection = await readImageSelection(scope.client, effectiveSignal);
  const blob = await generate(buildImageGenerateSpec(params, selection), signal);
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
export async function synthesize(
  text: string,
  speed: number,
  signal?: AbortSignal,
) {
  const data = await generate(
    {
      type: "speech-synthesize",
      text,
      language: "",
      audioFormat: "",
      ...(speed === 1 ? {} : { speed }),
      emotion: "",
      voiceRef: null,
      timingMode: "none",
      voiceRenderHints: null,
    },
    signal,
  );
  return data.arrayBuffer();
}
