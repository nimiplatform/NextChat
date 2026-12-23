import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";

// Vite's inline PNG imports resolve to URL strings, including in the Web release.
const logo =
  "data:image/png;base64," +
  readFileSync("app/icons/nextchat-bot.png", "base64");
jest.unstable_mockModule("@/app/icons/nextchat-bot.png", () => ({
  default: logo,
}));
// Next's Jest adapter maps SVGs and PNGs to one file mock.
jest.unstable_mockModule("@/app/components/button", () => ({
  IconButton: () => null,
}));
jest.unstable_mockModule("next/dynamic", () => ({
  default: () => () => null,
}));

const { render, screen } = await import("@testing-library/react");
const { createMessage, useChatStore } = await import("@/app/store");
const { ImagePreviewer } = await import("@/app/components/exporter");

test("PNG previews use local artwork without dropping message images", () => {
  useChatStore.getState().currentSession().mask.avatar = "270d-fe0f";
  const photo = "https://example.invalid/garden.png";
  const messages = [
    createMessage({
      content: [{ type: "image_url", image_url: { url: photo } }],
    }),
    createMessage({ role: "assistant", content: "Garden" }),
  ];
  const { container } = render(
    <ImagePreviewer topic="Garden" messages={messages} />,
  );
  expect(screen.getByAltText("logo")).toHaveAttribute("src", logo);
  expect(screen.getByAltText("message")).toHaveAttribute("src", photo);
  expect(container).toHaveTextContent("😃");
  expect(container).toHaveTextContent("✍");
  expect(screen.getAllByRole("img")).toHaveLength(2);
});
