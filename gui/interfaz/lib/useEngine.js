"use client";
import { useSyncExternalStore } from "react";
import { getEngine } from "./engine";

const none = () => () => {};
/** Devuelve el motor de la consola y re-renderiza el componente en cada cambio de estado. */
export function useEngine() {
  const e = getEngine();
  useSyncExternalStore(e ? e.subscribe : none, e ? e.getVersion : () => 0, () => 0);
  return e;
}
