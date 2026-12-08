import type { NimiDeclaredAiSlot, NimiShellBootstrap } from "@nimiplatform/app-shell";

export const NEXTCHAT_APP_ID = "io.github.nimiplatform.nextchat";

export const NEXTCHAT_SLOT_IDS = Object.freeze({
  main: "main",
  image: "image",
  speech: "speech",
  realtime: "realtime",
});

export const NEXTCHAT_AI_SLOTS: readonly NimiDeclaredAiSlot[] = Object.freeze([
  {
    slotId: NEXTCHAT_SLOT_IDS.main,
    capabilityContract: "text.generate",
    label: "Chat Model",
    description: "Primary conversation, prompt mask, and vision chat model.",
    required: true,
  },
  {
    slotId: NEXTCHAT_SLOT_IDS.image,
    capabilityContract: "image.generate",
    label: "Image Generation",
    description: "Optional model for generating images from prompts or tools.",
    required: false,
  },
  {
    slotId: NEXTCHAT_SLOT_IDS.speech,
    capabilityContract: "audio.synthesize",
    label: "Read-Aloud Speech",
    description: "Optional speech synthesis model for reading replies aloud.",
    required: false,
  },
  {
    slotId: NEXTCHAT_SLOT_IDS.realtime,
    capabilityContract: "realtime.interact",
    label: "Realtime Voice",
    description: "Optional realtime voice model for live microphone conversations.",
    required: false,
  },
]);

export const NEXTCHAT_DESKTOP_BOOTSTRAP: NimiShellBootstrap = Object.freeze({
  appId: NEXTCHAT_APP_ID,
  displayName: "NextChat",
  surfaceTone: "auto",
  accessMode: "auth-required",
  carrier: "native",
  aiSlots: NEXTCHAT_AI_SLOTS,
});
