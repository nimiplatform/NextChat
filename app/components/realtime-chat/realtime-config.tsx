import type { RealtimeConfig } from "@/app/store";
import Locale from "@/app/locales";
import { ListItem } from "../ui-lib";
export function RealtimeConfigList({
  realtimeConfig,
  updateConfig,
}: {
  realtimeConfig: RealtimeConfig;
  updateConfig: (f: (cfg: RealtimeConfig) => void) => void;
}) {
  return (
    <ListItem
      title={Locale.Settings.Realtime.Enable.Title}
      subTitle={Locale.Settings.Realtime.Enable.SubTitle}
    >
      <input
        aria-label={Locale.Settings.Realtime.Enable.Title}
        type="checkbox"
        checked={realtimeConfig.enable}
        onChange={(event) =>
          updateConfig((cfg) => {
            cfg.enable = event.target.checked;
          })
        }
      />
    </ListItem>
  );
}
