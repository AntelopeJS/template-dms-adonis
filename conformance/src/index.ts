import { lifecycle, watchLifecycle } from "./probe";
import { seedOnFirstStart } from "./page/seed";
import "./protocol/gate";

/** The module every host runs: the protocol gate, the pages and the probe routes. */
export async function construct(config?: { pages: boolean }): Promise<void> {
  lifecycle.push("construct");
  watchLifecycle();
  const hasPages = config?.pages !== false;
  seedOnFirstStart(!hasPages);
  if (hasPages) (await import("./page")).construct();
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
