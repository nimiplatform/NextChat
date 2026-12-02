import { installNimiShellRuntimeBridge } from "@nimiplatform/kit/shell/renderer/bridge";
import { createDesktopNimiAppSession } from "@nimiplatform/kit/auth/app/desktop";
import { mountNextChat } from "./mount";
installNimiShellRuntimeBridge();
const dispose = mountNextChat(createDesktopNimiAppSession(), "desktop");
if (import.meta.hot) import.meta.hot.dispose(dispose);
