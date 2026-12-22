import { StoreKey } from "@/app/constant";
import { generateImage } from "../nimi/generation";
import { requireSlotRuntime } from "../nimi/session";
import { NEXTCHAT_SLOT_IDS } from "../nimi/slots";
import { blobDataUrl } from "../utils/chat";
import { createPersistStore } from "@/app/utils/store";
import { nanoid } from "nanoid";
import { models, getModelParamBasicData } from "@/app/components/sd/sd-panel";

const defaultModel = {
  name: models[0].name,
  value: models[0].value,
};

const defaultParams = getModelParamBasicData(models[0].params({}), {});

const DEFAULT_SD_STATE = {
  currentId: 0,
  draw: [],
  currentModel: defaultModel,
  currentParams: defaultParams,
};

export const useSdStore = createPersistStore<
  {
    currentId: number;
    draw: any[];
    currentModel: typeof defaultModel;
    currentParams: any;
  },
  {
    getNextId: () => number;
    sendTask: (data: any, okCall?: Function) => void;
    updateDraw: (draw: any) => void;
    setCurrentModel: (model: any) => void;
    setCurrentParams: (data: any) => void;
  }
>(
  DEFAULT_SD_STATE,
  (set, _get) => {
    function get() {
      return {
        ..._get(),
        ...methods,
      };
    }

    const methods = {
      getNextId() {
        const id = ++_get().currentId;
        set({ currentId: id });
        return id;
      },
      sendTask(data: any, okCall?: Function) {
        void (async () => {
          const access = await requireSlotRuntime({
            feature: "Image generation",
            slotId: NEXTCHAT_SLOT_IDS.image,
          });
          if (!access.ok) return;
          const task = { ...data, id: nanoid(), status: "running" };
          set({ draw: [task, ..._get().draw] });
          this.getNextId();
          okCall?.();
          await this.stabilityRequestCall(task, access.scope.signal);
        })();
      },
      async stabilityRequestCall(data: any, lifetime?: AbortSignal) {
        try {
          const image = await generateImage(data.params, lifetime);
          const img_data = await blobDataUrl(image);
          lifetime?.throwIfAborted();
          this.updateDraw({ ...data, status: "success", img_data });
        } catch (e) {
          if (lifetime?.aborted) return;
          this.updateDraw({ ...data, status: "error", error: String(e) });
        }
      },
      updateDraw(_draw: any) {
        const draw = (_get().draw || []).slice();
        draw.some((item, index) => {
          if (item.id === _draw.id) {
            draw[index] = _draw;
            set(() => ({ draw }));
            return true;
          }
        });
      },
      setCurrentModel(model: any) {
        set({ currentModel: model });
      },
      setCurrentParams(data: any) {
        set({
          currentParams: data,
        });
      },
    };

    return methods;
  },
  {
    name: StoreKey.SdList,
    version: 1.0,
  },
);
