import { type ModuleSource, registerHooks } from "node:module";
import { z } from "zod";

const PlantedEdit = z.object({
  file: z.string(),
  find: z.string(),
  replace: z.string(),
});

/** One edit of a bug planted on purpose: `find` appears once in the file, and the process runs with `replace` instead. */
export type PlantedEdit = z.infer<typeof PlantedEdit>;

export const PLANT_VARIABLE = "DMS_CONFORMANCE_PLANT";

const PACKAGE = /\/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*\/node_modules\/)/;

function readPlant(): PlantedEdit | undefined {
  const text = process.env[PLANT_VARIABLE];
  return text ? PlantedEdit.parse(JSON.parse(text)) : undefined;
}

const isText = (source: ModuleSource): source is string =>
  typeof source === "string";

function plantIn(source: string, { file, find, replace }: PlantedEdit): string {
  const pieces = source.split(find);
  if (pieces.length !== 2)
    throw new Error(
      `${file} holds the planted text ${pieces.length - 1} times`,
    );
  return pieces.join(replace);
}

/**
 * Loaded into a host before anything else (`node --require`): tells the suite
 * each package the process loads, and plants the bug it is asked to.
 */
const plant = readPlant();
const loaded = new Set<string>();

registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    const name = PACKAGE.exec(url)?.[1];
    if (name && !loaded.has(name)) {
      loaded.add(name);
      process.send?.({ loadedPackage: name });
    }
    if (!plant || !url.endsWith(plant.file)) return result;
    if (!result.source) throw new Error(`${plant.file} came without source`);
    process.send?.({ planted: plant.file });
    const { source } = result;
    const text = isText(source) ? source : new TextDecoder().decode(source);
    return { ...result, source: plantIn(text, plant) };
  },
});
