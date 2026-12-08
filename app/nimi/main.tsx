import {
  ensureNimiShellMounted,
  getNimiShell,
} from "@nimiplatform/app-shell/runtime";
import { mountNextChat } from "./mount";

if (
  typeof document !== "undefined"
  && !document.getElementById("nimi-shell-bootstrap")
  && typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== "undefined"
) {
  const script = document.createElement("script");
  script.id = "nimi-shell-bootstrap";
  script.type = "application/json";
  script.textContent = JSON.stringify(__NIMI_APP_SHELL_BOOTSTRAP__);
  (document.head ?? document.documentElement).appendChild(script);
}

ensureNimiShellMounted(document);
const dispose = mountNextChat("desktop");

if (typeof window !== "undefined") {
  window.addEventListener(
    "pagehide",
    () => getNimiShell()?.session?.dispose(),
    { once: true },
  );
}

if (import.meta.hot) import.meta.hot.dispose(dispose);
