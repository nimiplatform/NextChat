/** @jest-environment node */
import { jest } from "@jest/globals";
import type { NimiAIConfigEffectiveSelection } from "@nimiplatform/sdk/ai";
import type { NimiAppSession } from "@nimiplatform/app-shell";
import { bindSession } from "../app/nimi/session";
import { buildImageGenerateSpec, generateImage } from "../app/nimi/generation";

const localSdSelection: NimiAIConfigEffectiveSelection = {
  capabilityContract: "image.generate",
  state: "ready",
  reasons: [],
  resource: {
    oneofKind: "local",
    local: {
      loadoutRef: "local-sd-qwen-image-21-q4",
      label: "Qwen Image 21 Local · Q4",
      capabilityContract: "image.generate",
      implementation: {
        implementationId: "sd.cpp",
        driverId: "stable-diffusion",
        driverDialect: "sd.cpp",
      },
      implementationSupportedFeatures: [],
      configuredFeatures: [],
      state: "ready",
      reasons: [],
    },
  },
  capabilityProfile: {
    wireDialect: "stable-diffusion",
    inputRoles: [],
    silentIgnoreFields: [],
    detail: {
      oneofKind: "image",
      image: {
        supportedBackgrounds: [],
        supportedControlTypes: [],
        supportedOutputFormats: ["png"],
        supportedSizes: [],
        supportedAspectRatios: [],
        supportsNegativePrompt: true,
        supportsSeed: true,
        supportsStrength: true,
        supportedScales: [],
      },
    },
  },
};

const geminiCloudSelection: NimiAIConfigEffectiveSelection = {
  capabilityContract: "image.generate",
  state: "ready",
  reasons: [],
  resource: {
    oneofKind: "cloud",
    cloud: {
      connector: {
        connectorRef: "connector-gemini",
        label: "Gemini",
        provider: "gemini",
        state: "ready",
        reasons: [],
      },
      target: {
        connectorRef: "connector-gemini",
        label: "gemini-nano-banana-3",
        capabilityContract: "image.generate",
        target: {
          provider: "gemini",
          modelId: "gemini-nano-banana-3",
          wireDialect: "gemini.images",
          targetSource: "catalog",
        },
        supportedFeatures: [],
        state: "ready",
        reasons: [],
      },
    },
  },
  capabilityProfile: {
    wireDialect: "gemini.images",
    inputRoles: [],
    silentIgnoreFields: [],
    detail: {
      oneofKind: "image",
      image: {
        supportedBackgrounds: ["auto", "transparent", "opaque"],
        supportedControlTypes: [],
        supportedOutputFormats: ["png", "jpeg", "svg"],
        supportedSizes: ["1K", "2K", "4K", "8K"],
        supportedAspectRatios: [
          "1:1",
          "2:3",
          "3:2",
          "3:4",
          "4:3",
          "4:5",
          "5:4",
          "9:16",
          "16:9",
          "21:9",
        ],
        supportsNegativePrompt: false,
        supportsSeed: true,
        supportsStrength: false,
        supportedScales: [],
      },
    },
  },
};

afterEach(() => {
  bindSession(null);
});

test("default call omits aspectRatio, size, style, quality, negativePrompt and seed", () => {
  for (const selection of [undefined, localSdSelection, geminiCloudSelection]) {
    const spec = buildImageGenerateSpec({ prompt: "A quiet harbor" }, selection);
    expect(spec).toEqual({
      type: "image-generate",
      prompt: "A quiet harbor",
      negativePrompt: "",
      aspectRatio: "",
      style: "",
      size: "",
      quality: "",
      outputFormat: "",
    });
  }
});

test("Local SD profile translates aspectRatio to 64-aligned size, folds style into prompt, drops quality and coerces outputFormat to png", () => {
  const spec = buildImageGenerateSpec(
    {
      prompt: "A quiet harbor",
      negative_prompt: "blurry",
      aspect_ratio: "16:9",
      style: "analog-film",
      quality: "hd",
      seed: 42,
      output_format: "webp",
    },
    localSdSelection,
  );
  expect(spec).toEqual({
    type: "image-generate",
    prompt: "A quiet harbor, analog film style",
    negativePrompt: "blurry",
    aspectRatio: "",
    style: "",
    size: "1024x576",
    quality: "",
    outputFormat: "png",
    seed: 42,
  });

  // Also check other standard ratios and profile-only Local SD detection (no resource metadata).
  const profileOnlyLocal: NimiAIConfigEffectiveSelection = {
    ...localSdSelection,
    resource: null,
  };
  expect(
    buildImageGenerateSpec(
      {
        prompt: "Portrait",
        aspect_ratio: "3:4",
        style: "anime",
        output_format: "jpeg",
      },
      profileOnlyLocal,
    ),
  ).toMatchObject({
    prompt: "Portrait, anime style",
    aspectRatio: "",
    size: "768x1024",
    style: "",
    quality: "",
    outputFormat: "png",
  });
  expect(
    buildImageGenerateSpec(
      { prompt: "Square", aspect_ratio: "1:1" },
      localSdSelection,
    ),
  ).toMatchObject({ aspectRatio: "", size: "1024x1024" });
  expect(
    buildImageGenerateSpec(
      { prompt: "Tall", aspect_ratio: "9:16" },
      localSdSelection,
    ),
  ).toMatchObject({ aspectRatio: "", size: "576x1024" });
});

test("Cloud Connector (gemini-nano-banana-3 shape) passes supported aspectRatio, omits negativePrompt and coerces unsupported outputFormat", () => {
  const spec = buildImageGenerateSpec(
    {
      prompt: "A lantern in snow",
      negative_prompt: "blurry",
      aspect_ratio: "16:9",
      seed: "7",
      output_format: "webp",
    },
    geminiCloudSelection,
  );
  expect(spec).toEqual({
    type: "image-generate",
    prompt: "A lantern in snow",
    negativePrompt: "",
    aspectRatio: "16:9",
    style: "",
    size: "",
    quality: "",
    outputFormat: "png",
    seed: 7,
  });

  // Supported jpeg format is preserved on Gemini; unsupported ratio 9:21 picks closest supported ratio instead of invalid WxH size.
  expect(
    buildImageGenerateSpec(
      {
        prompt: "Tall tower",
        aspect_ratio: "9:21",
        output_format: "jpeg",
      },
      geminiCloudSelection,
    ),
  ).toMatchObject({
    aspectRatio: "9:16",
    size: "",
    outputFormat: "jpeg",
  });

  // Cloud routes with enumerated WxH sizes translate aspect ratio to closest WxH and respect supportsSeed: false.
  const enumeratedCloud: NimiAIConfigEffectiveSelection = {
    ...geminiCloudSelection,
    capabilityProfile: {
      wireDialect: "openai.images",
      inputRoles: [],
      silentIgnoreFields: [],
      detail: {
        oneofKind: "image",
        image: {
          supportedBackgrounds: [],
          supportedControlTypes: [],
          supportedOutputFormats: ["png", "jpeg", "webp"],
          supportedSizes: ["1024x1024", "1024x1536", "1536x1024"],
          supportedAspectRatios: [],
          supportsNegativePrompt: false,
          supportsSeed: false,
          supportsStrength: false,
          supportedScales: [],
        },
      },
    },
  };
  expect(
    buildImageGenerateSpec(
      {
        prompt: "Poster",
        aspect_ratio: "3:4",
        style: "vivid",
        seed: 0,
        output_format: "webp",
      },
      enumeratedCloud,
    ),
  ).toEqual({
    type: "image-generate",
    prompt: "Poster",
    negativePrompt: "",
    aspectRatio: "",
    style: "vivid",
    size: "1024x1536",
    quality: "",
    outputFormat: "webp",
  });
});

test("generateImage queries image slot aiConfig and submits adapted spec", async () => {
  const getConfig = jest.fn(async () => ({
    config: null,
    revision: "1",
    effectiveSelections: [localSdSelection],
  }));
  const submit = jest.fn(async () => {
    throw new Error("Stop at submission");
  });
  const scope = {
    signal: new AbortController().signal,
    client: {
      aiConfig: { get: getConfig },
      ai: { scenarioJobs: { submit } },
    },
  };
  bindSession({
    getSnapshot: () => ({ runtime: { status: "connected", scope } }),
  } as unknown as NimiAppSession);

  await expect(
    generateImage({
      prompt: "Celadon teacup",
      negative_prompt: "watermark",
      aspect_ratio: "4:3",
      style: "cinematic",
      output_format: "webp",
      seed: 9,
    }),
  ).rejects.toThrow("Stop at submission");

  expect(getConfig).toHaveBeenCalledWith({ slotId: "image" });
  expect(submit).toHaveBeenCalledWith(
    {
      type: "image-generate",
      prompt: "Celadon teacup, cinematic style",
      negativePrompt: "watermark",
      aspectRatio: "",
      style: "",
      size: "1024x768",
      quality: "",
      outputFormat: "png",
      seed: 9,
    },
    { selection: { slotId: "image" } },
  );
});
