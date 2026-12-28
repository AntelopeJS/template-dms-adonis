import type { IncomingMessage } from "node:http";
import {
  Context,
  Controller,
  Get,
  HTTPResult,
  Parameter,
  type RequestContext,
} from "@antelopejs/interface-api";
import { authenticateRequestUser } from "@antelopejs/interface-dms/auth";
import {
  DEFAULT_EXPORT_FORMAT,
  downloadExportJob,
  type ExportJobGenerateContext,
  type ExportWriter,
  getExporter,
  getExportJobStatus,
  runExportJob,
} from "@antelopejs/interface-dms/base/export-jobs";
import { HasPermission } from "@antelopejs/interface-dms/permissions";
import { z } from "zod";
import type { Page } from "../page";
import { Refusal } from "../refusal";
import { identify, missingPermission } from "./access";
import { permissionIdOf } from "./pages";

/** The most rows a list answers at a time. */
const ROWS_PER_CALL = 200;
/** What the dashboard sends for the file itself, and the range this loop chooses. */
const NOT_OF_THE_LIST = ["format", "delivery", "offset", "limit"];

const List = z.object({
  results: z.array(z.record(z.string(), z.json())),
  total: z.number(),
});

interface Exported {
  page: Page;
  origin?: string;
}
const exported = new Map<string, Exported>();
const served = new Map<string, ReturnType<typeof addRoutes>>();

/** The address this server received a request on, which it can call itself back on. */
function ownOrigin({ socket }: IncomingMessage): string {
  const { localAddress = "127.0.0.1", localPort } = socket;
  const address = localAddress.replace("::ffff:", "");
  const host = address.includes(":") ? `[${address}]` : address;
  return `${"encrypted" in socket ? "https" : "http"}://${host}:${localPort}`;
}

/** Lets in a member who may export the page, and list it. */
async function openExport(context: RequestContext, { page }: Exported) {
  try {
    const { permissions } = await identify(context);
    for (const action of ["list", "export"] as const) {
      const permissionId = permissionIdOf(page, action);
      if (!(await HasPermission(permissions, permissionId)))
        throw missingPermission(permissionId);
    }
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    throw new HTTPResult(error.status, error.body);
  }
  return authenticateRequestUser(context);
}

/** Reads the application's own list as the member, so their workspace, search and filters hold in the file too. */
async function writeRows(
  context: RequestContext,
  { page, origin }: Exported,
  writer: ExportWriter,
  { reportProgress, signal }: ExportJobGenerateContext,
): Promise<void> {
  const { rawRequest, url } = context;
  const { authorization = "" } = rawRequest.headers;
  const address = `${origin ?? ownOrigin(rawRequest)}${page.table.url}/list`;
  const query = new URLSearchParams(url.searchParams);
  for (const name of NOT_OF_THE_LIST) query.delete(name);
  query.set("limit", String(ROWS_PER_CALL));
  const headers = Object.keys(page.table.columns);
  let read = 0;
  for (;;) {
    query.set("offset", String(read));
    const answer = await fetch(`${address}?${query.toString()}`, {
      headers: { authorization },
      redirect: "error",
      signal,
    });
    if (!answer.ok)
      throw new Error(`${page.table.url}/list answered ${answer.status}`);
    const { results, total } = List.parse(await answer.json());
    for (const row of results) writer.appendRow(headers, row);
    read += results.length;
    if (results.length === 0 || read >= total) return;
    await reportProgress((read / total) * 100);
  }
}

/** The three addresses the dashboard exports a table with, under the table's own. */
function addRoutes(url: string) {
  const current = () => {
    const found = exported.get(url);
    if (!found) throw new HTTPResult(404, { code: "unknown_page" });
    return found;
  };
  const scopeOf = ({ page }: Exported) => `native:${page.id}`;

  class TableExport extends Controller(`${url}/export`) {
    @Get("/start")
    async start(@Context() context: RequestContext) {
      const table = current();
      const user = await openExport(context, table);
      const { searchParams } = context.url;
      const exporter = await getExporter(
        searchParams.get("format") ?? DEFAULT_EXPORT_FORMAT,
      );
      return runExportJob({
        ctx: context,
        user,
        scope: scopeOf(table),
        filename: table.page.name,
        extension: exporter.extension,
        contentType: exporter.contentType,
        delivery: searchParams.get("delivery") ?? undefined,
        generate: async (job) => {
          const writer = exporter.createWriter(job.localPath);
          try {
            writer.writeHeaders(Object.keys(table.page.table.columns));
            await writeRows(context, table, writer, job);
          } finally {
            writer.close();
          }
        },
      });
    }

    @Get("/status/:job")
    async status(
      @Context() context: RequestContext,
      @Parameter("job") job: string,
    ) {
      const table = current();
      const user = await openExport(context, table);
      return getExportJobStatus(context, user, job, { scope: scopeOf(table) });
    }

    @Get("/download/:job")
    async download(
      @Context() context: RequestContext,
      @Parameter("job") job: string,
    ) {
      const table = current();
      const user = await openExport(context, table);
      await downloadExportJob(context, user, job, { scope: scopeOf(table) });
    }
  }
  return TableExport;
}

/** Serves the export of a page that offers one, or stops serving it. `origin` is where its application answers, when that is not this server. */
export function serveExport(page: Page, origin?: string): void {
  const { url } = page.table;
  if (!page.table.export) {
    exported.delete(url);
    return;
  }
  exported.set(url, { page, origin });
  if (!served.has(url)) served.set(url, addRoutes(url));
}
