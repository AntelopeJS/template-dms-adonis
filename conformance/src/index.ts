import { construct as constructPages } from "./page";
import { lifecycle, watchLifecycle } from "./probe";
import "./protocol/gate";

/** The module every host runs: the protocol gate, the pages and the probe routes. */
export function construct(): void {
  lifecycle.push("construct");
  watchLifecycle();
  constructPages();
}

export function start(): void {
  lifecycle.push("start");
}

/** What the suite reads once the process has gone: whether each step ran, and in which order. */
const report = (step: string) => {
  process.send?.({ step });
};

export const drain = () => report("drain");
export const stop = () => report("stop");
export const destroy = () => report("destroy");
