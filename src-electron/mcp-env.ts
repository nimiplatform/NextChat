import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

export function getMcpChildEnvironment(configEnv?: Record<string, string>) {
  return {
    ...getDefaultEnvironment(),
    ...configEnv,
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
  };
}
