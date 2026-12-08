import { createContext } from "react";

export const ChatModelContext = createContext<{
  state: "checking" | "missing" | "blocked" | "unavailable" | "disconnected" | "ready";
  open: () => void;
} | null>(null);
