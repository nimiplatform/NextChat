import { lazy, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import { NimiThemeProvider, TooltipProvider } from "@nimiplatform/kit/ui";
import { NimiAppChrome } from "@nimiplatform/kit/ui/app-chrome";
import {
  NimiAppSessionProvider,
  NimiAppAccessGate,
  NimiConnectionDock,
  useNimiAppSession,
} from "@nimiplatform/kit/auth/app";
import { AppModelConfigSurface } from "@nimiplatform/kit/features/model-config";
import type { NimiAppSession } from "@nimiplatform/kit/core/app-session";
import { bindSession } from "./session";
import pkg from "../../package.json";
import "./kit.css";
import "../styles/globals.scss";
import "../styles/markdown.scss";
import "../styles/highlight.scss";

const Home = lazy(() =>
  import("../components/home").then((module) => ({ default: module.Home })),
);
const language = navigator.language.startsWith("zh") ? "zh" : "en";
const title = language === "zh" ? "AI 模型" : "AI models";
function Workspace({ platform }: { platform: "web" | "desktop" }) {
  const { snapshot } = useNimiAppSession();
  const [settings, setSettings] = useState(false);
  const ready = snapshot.runtime.status === "connected";
  const chat = (
    <Suspense fallback={<p>NextChat…</p>}>
      <Home />
    </Suspense>
  );
  return (
    <div className="nextchat-frame">
      {platform === "desktop" ? (
        <NimiAppChrome
          metadata={{
            name: "NextChat",
            version: pkg.version,
            license: pkg.license,
          }}
          locale={language}
        />
      ) : (
        <NimiConnectionDock language={language} />
      )}
      <div className="nextchat-config-bar">
        <button
          type="button"
          disabled={!ready}
          onClick={() => setSettings(true)}
        >
          {title}
        </button>
      </div>
      <main className="nextchat-product">
        {platform === "web" ? (
          <NimiAppAccessGate
            retainWebView
            title="NextChat"
            language={language}
            webApp={{}}
          >
            {(view) => <div key={view.viewKey}>{chat}</div>}
          </NimiAppAccessGate>
        ) : (
          <NimiAppAccessGate title="NextChat" language={language}>
            {() => chat}
          </NimiAppAccessGate>
        )}
      </main>
      {settings && snapshot.runtime.status === "connected" && (
        <dialog
          open
          aria-label={title}
          className="nextchat-model-dialog"
          onKeyDown={(event) => {
            if (event.key === "Escape" && event.target === event.currentTarget)
              setSettings(false);
          }}
        >
          <button type="button" onClick={() => setSettings(false)}>
            {language === "zh" ? "关闭" : "Close"}
          </button>
          <AppModelConfigSurface
            scope={snapshot.runtime.scope}
            appId="io.github.nimiplatform.nextchat"
            language={language}
            contentLayer="dialog"
            capabilityContracts={[
              "text.generate",
              "image.generate",
              "audio.synthesize",
              "realtime.interact",
            ]}
          />
        </dialog>
      )}
    </div>
  );
}
export function mountNextChat(
  session: NimiAppSession,
  platform: "desktop" | "web",
) {
  bindSession(session);
  const root = createRoot(document.getElementById("root")!);
  root.render(
    <NimiThemeProvider accentPack="nimi-accent">
      <TooltipProvider>
        <NimiAppSessionProvider session={session}>
          <Workspace platform={platform} />
        </NimiAppSessionProvider>
      </TooltipProvider>
    </NimiThemeProvider>,
  );
  void session.start();
  return () => {
    root.unmount();
    session.dispose();
  };
}
