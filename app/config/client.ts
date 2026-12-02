import pkg from "../../package.json";
import { DEFAULT_INPUT_TEMPLATE } from "../constant";
export function getClientConfig() {
  return {
    version: "v" + pkg.version,
    buildMode: "export",
    isApp: true,
    template: DEFAULT_INPUT_TEMPLATE,
    commitDate: "",
    commitHash: "",
  };
}
