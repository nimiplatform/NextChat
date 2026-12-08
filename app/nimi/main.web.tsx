import { mountNextChat } from "./mount";

const dispose = mountNextChat("web");
if (import.meta.hot) import.meta.hot.dispose(dispose);
