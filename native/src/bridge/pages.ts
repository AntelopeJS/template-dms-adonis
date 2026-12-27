import { GetMetadata } from "@antelopejs/interface-core";
import {
  DefaultDataTypes,
  serializeType,
  type DataType,
} from "@antelopejs/interface-dms/base/data-types";
import { Form } from "@antelopejs/interface-dms/base/form";
import { DefaultLayout } from "@antelopejs/interface-dms/base/layouts";
import {
  tableViewPresenceTopic,
  tableViewRowTopic,
} from "@antelopejs/interface-dms/base/table-view/realtime";
import { ComponentBuilder } from "@antelopejs/interface-dms/component";
import {
  type CategoryInfo,
  PageController,
  PageMetadata,
  RootCategory,
} from "@antelopejs/interface-dms/page";
import { HasPermission } from "@antelopejs/interface-dms/permissions";
import { RegisterPageTopic } from "@antelopejs/interface-dms/realtime";
import { ACTIONS, type Action, type Column, type Page } from "../page";

/** The key of the table in its page, in the permission ids and in the address of an open row. */
export const TABLE_KEY = "table";

/** What the DMS calls each action, in its permission ids and in the roles editor. */
const PERMISSIONS: Record<
  Action | "export",
  { id: string; title: string; icon: string }
> = {
  list: { id: "list", title: "$dms.table.action_list", icon: "i-ph-list" },
  get: { id: "view", title: "$dms.table.action_view", icon: "i-ph-eye" },
  create: { id: "add", title: "$dms.table.action_add", icon: "i-ph-plus" },
  update: {
    id: "edit",
    title: "$dms.table.action_edit",
    icon: "i-ph-pencil",
  },
  delete: {
    id: "delete",
    title: "$dms.table.action_delete",
    icon: "i-ph-trash",
  },
  export: {
    id: "export",
    title: "$dms.table.action_export",
    icon: "i-ph-export",
  },
};

export const permissionIdOf = ({ id }: Page, action: Action | "export") =>
  `${id}.${TABLE_KEY}.${PERMISSIONS[action].id}`;

export async function allowedActions(
  page: Page,
  permissions: Set<string>,
): Promise<Action[]> {
  const holds = await Promise.all(
    ACTIONS.map((action) =>
      HasPermission(permissions, permissionIdOf(page, action)),
    ),
  );
  return ACTIONS.filter((_, index) => holds[index]);
}

function typeOf(column: Column): DataType {
  if (column.type === "text")
    return new DefaultDataTypes.StringType({ maxLength: column.max });
  if (column.type === "number")
    return new DefaultDataTypes.NumberType({
      min: column.min,
      max: column.max,
    });
  return new DefaultDataTypes.SelectType({ items: column.choices });
}

function columnsOf({ table }: Page) {
  return Object.entries(table.columns).map(([id, column]) => ({
    id,
    header: column.label,
    type: serializeType(typeOf(column)),
    accessorKey: id,
    listable: true,
    enableSorting: column.sort === true || id === table.title,
    enableColumnFilter: column.filter === true,
    readonlyBehavior: "default",
  }));
}

/** The form the dashboard opens to create, change or read a row. It reads and writes at the application's own addresses. */
async function formOf({ table }: Page, action: "create" | "update" | "get") {
  const { url } = table;
  const fields = Object.entries(table.columns).map(([id, column]) => ({
    id,
    label: column.label,
    type: typeOf(column),
    disabled: action === "get",
    required: action !== "get" && column.required === true,
  }));
  const row = `${url}/get?id={{params.id}}`;
  if (action === "get") return Form({ fields, fetchUrl: row }).serialize();
  if (action === "update")
    return Form({
      fields,
      fetchUrl: row,
      submitUrl: `${url}/edit?id={{params.id}}`,
      submitUrlMethod: "PUT",
    }).serialize();
  return Form({
    fields,
    fetchUrl: `${url}/get?id={{query.duplicate}}`,
    submitUrl: `${url}/new`,
    submitUrlMethod: "POST",
    kind: "create",
  }).serialize();
}

/** The table of a page, as the dashboard draws the ones written with `TableView`. */
async function tableOf(page: Page, offered: readonly Action[]) {
  const { table, name } = page;
  const [create, update, get] = await Promise.all([
    formOf(page, "create"),
    formOf(page, "update"),
    formOf(page, "get"),
  ]);
  const options = {
    location: table.url,
    rowIdKey: table.id,
    columns: columnsOf(page),
    caption: name,
    labelKey: table.title,
    defaultSort: { field: table.title },
    searchable: Object.values(table.columns).some(
      (column) => column.type === "text" && column.search,
    ),
    searchPlaceholder: table.searchPlaceholder,
    pageSize: table.pageSize,
    displays: [{ id: "table" }],
    enableTableExport: false,
    enableTableImport: false,
    formContainer: { type: "modal", size: "md" },
  };
  const builder = new ComponentBuilder<object>("dms-table-view")
    .options(options)
    .meta({ name, icon: "i-ph-table" })
    .onCreated(({ pageInfo }) => {
      if (!pageInfo) return;
      RegisterPageTopic(pageInfo.fullId, tableViewRowTopic(table.url));
      RegisterPageTopic(pageInfo.fullId, tableViewPresenceTopic(table.url));
    })
    .onFilter(async (permissions, served) => {
      const held = await allowedActions(page, permissions);
      const can = (action: Action) =>
        offered.includes(action) && held.includes(action);
      const isExported =
        page.table.export &&
        (await HasPermission(permissions, permissionIdOf(page, "export")));
      return {
        ...served,
        enableTableExport: isExported,
        rowActions: {
          add: can("create"),
          duplicate: can("create"),
          edit: can("update"),
          delete: can("delete"),
          details: can("get") && !can("update"),
          copyLink: can("get"),
        },
        formComponents: {
          ...(can("create") && { new: create }),
          ...(can("update") && { edit: update }),
          ...(can("get") && { view: get }),
        },
      };
    });
  const permissions = page.table.export
    ? [...offered, "export" as const]
    : offered;
  for (const action of permissions) {
    const { id, title, icon } = PERMISSIONS[action];
    builder.action(id, { title, icon });
  }
  return builder;
}

const sections = new Map<string, CategoryInfo>();
const registered = new Map<string, PageMetadata>();

/** Adds a page to the dashboard, or replaces the one of the same id. */
export async function registerPage(
  page: Page,
  offered: readonly Action[],
): Promise<void> {
  const [sectionId = "", pageId = ""] = page.id.split(".");
  const { name: displayName, ...section } = page.section;
  const category =
    sections.get(sectionId) ??
    RootCategory(sectionId, { displayName, ...section });
  sections.set(sectionId, category);
  registered.get(page.id)?.Dispose();
  const { name, description, icon, order } = page;
  const controller = PageController(
    pageId,
    { displayName: name, description, icon, order, category },
    DefaultLayout(),
  );
  const metadata = GetMetadata(controller, PageMetadata);
  metadata.SetComponent(TABLE_KEY, await tableOf(page, offered));
  await metadata.Register();
  registered.set(page.id, metadata);
}
