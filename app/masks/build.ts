import fs from "fs";
import path from "path";
import { CN_MASKS } from "./cn";
import { TW_MASKS } from "./tw";
import { EN_MASKS } from "./en";

import { type BuiltinMask } from "./typing";

const BUILTIN_MASKS: Record<string, BuiltinMask[]> = {
  cn: CN_MASKS,
  tw: TW_MASKS,
  en: EN_MASKS,
};

const output = path.join(import.meta.dirname, "builtin.generated.json");
const content = JSON.stringify(BUILTIN_MASKS);
if (!fs.existsSync(output) || fs.readFileSync(output, "utf8") !== content) {
  fs.writeFileSync(output, content);
}
