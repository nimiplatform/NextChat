import { TTSConfig, TTSConfigValidator } from "../store";

import Locale from "../locales";
import { ListItem } from "./ui-lib";

import { InputRange } from "./input-range";

export function TTSConfigList(props: {
  ttsConfig: TTSConfig;
  updateConfig: (updater: (config: TTSConfig) => void) => void;
}) {
  return (
    <>
      <ListItem
        title={Locale.Settings.TTS.Enable.Title}
        subTitle={Locale.Settings.TTS.Enable.SubTitle}
      >
        <input
          aria-label={Locale.Settings.TTS.Enable.Title}
          type="checkbox"
          checked={props.ttsConfig.enable}
          onChange={(e) =>
            props.updateConfig(
              (config) => (config.enable = e.currentTarget.checked),
            )
          }
        ></input>
      </ListItem>
      {/* <ListItem
        title={Locale.Settings.TTS.Autoplay.Title}
        subTitle={Locale.Settings.TTS.Autoplay.SubTitle}
      >
        <input
          type="checkbox"
          checked={props.ttsConfig.autoplay}
          onChange={(e) =>
            props.updateConfig(
              (config) => (config.autoplay = e.currentTarget.checked),
            )
          }
        ></input>
      </ListItem> */}
      <ListItem
        title={Locale.Settings.TTS.Speed.Title}
        subTitle={Locale.Settings.TTS.Speed.SubTitle}
      >
        <InputRange
          aria={Locale.Settings.TTS.Speed.Title}
          value={props.ttsConfig.speed?.toFixed(1)}
          min="0.3"
          max="4.0"
          step="0.1"
          onChange={(e) => {
            props.updateConfig(
              (config) =>
                (config.speed = TTSConfigValidator.speed(
                  e.currentTarget.valueAsNumber,
                )),
            );
          }}
        ></InputRange>
      </ListItem>
    </>
  );
}
