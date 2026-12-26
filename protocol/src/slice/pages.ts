import {
  Context,
  Controller,
  Get,
  HTTPResult,
  Parameter,
  type QueryValue,
  type RequestContext,
} from "@antelopejs/interface-api";
import { IfAuthUser } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { CustomComponent } from "@antelopejs/interface-dms/base/custom";
import { EmptyLayout } from "@antelopejs/interface-dms/base/layouts";
import { RoleModel, TenantMemberModel } from "@antelopejs/interface-dms/db";
import {
  type CategoryInfo,
  GetPageLayoutBySlug,
  PageController,
  type PageInfo,
  pagesCategory,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { withLayoutRequest } from "@antelopejs/interface-dms/page/internal/layout-request";
import { getRequestTenantId } from "@antelopejs/interface-dms/request-tenant";
import { TenantScopedModel } from "@antelopejs/interface-dms/tenant-scoped-model";
import { type Caller, canOpen, readCaller } from "./access";

type MenuEntry = PageInfo | CategoryInfo;

const pages = new Map<string, PageInfo>();
const categories = new Map<string, CategoryInfo>();

/** The `interface-dms/page` contract: what a page module registers into. */
export const pagesImplementation = {
  internal: {
    RegisterCategory: {
      register: (category: CategoryInfo) => {
        categories.set(category.fullId, category);
      },
      unregister: (category: CategoryInfo) => {
        categories.delete(category.fullId);
      },
    },
    RegisterPage: {
      register: (page: PageInfo) => {
        const taken = pages.get(page.fullSlug);
        if (taken && taken.fullId !== page.fullId)
          throw new Error(
            `${page.fullSlug} is served by ${taken.fullId} and ${page.fullId}`,
          );
        pages.set(page.fullSlug, page);
      },
      unregister: (page: PageInfo) => {
        pages.delete(page.fullSlug);
      },
    },
  },
  NotifyMenuChanged: () => undefined,
  GetFrontendModules: () => [],
};

interface ServedEntry {
  id: string;
  fullId: string;
  fullSlug: string;
  displayName: string;
  order?: number;
  hasAccess: boolean;
  categoryId?: string;
}

interface MenuNode extends ServedEntry {
  children: Record<string, MenuNode>;
  childrenOrders: string[];
}

const isIdentified = (
  category: MenuEntry["category"],
): category is CategoryInfo =>
  typeof category === "object" && typeof category.fullId === "string";

/** An entry as the dashboard reads it: its category by id, and nothing but its address when refused. */
async function serve(caller: Caller, entry: MenuEntry): Promise<ServedEntry> {
  const { category, ...rest } = entry;
  const hasAccess = await canOpen(caller, entry);
  return {
    ...rest,
    ...(!hasAccess && {
      displayName: "",
      description: undefined,
      icon: undefined,
      permission: undefined,
    }),
    ...(isIdentified(category) && { categoryId: category.fullId }),
    hasAccess,
  };
}

/**
 * Whether every level above an entry is registered. The contract declares its
 * settings categories on import, under a settings page this host does not serve.
 */
function isPlaced(fullId: string, known: Set<string>): boolean {
  const end = fullId.lastIndexOf(".");
  if (end === -1) return true;
  const parentId = fullId.slice(0, end);
  return known.has(parentId) && isPlaced(parentId, known);
}

async function serveAll<T extends MenuEntry>(
  caller: Caller,
  entries: Map<string, T>,
): Promise<Map<string, ServedEntry>> {
  const known = new Set(
    [...pages.values(), ...categories.values()].map(({ fullId }) => fullId),
  );
  const placed = [...entries].filter(([, { fullId }]) =>
    isPlaced(fullId, known),
  );
  const served = await Promise.all(
    placed.map(
      async ([key, entry]) => [key, await serve(caller, entry)] as const,
    ),
  );
  return new Map(
    served.filter(([, entry]) => caller.user !== undefined || entry.hasAccess),
  );
}

const byOrder = (a: MenuNode, b: MenuNode) =>
  (a.order ?? 0) - (b.order ?? 0) ||
  a.displayName.localeCompare(b.displayName) ||
  a.id.localeCompare(b.id);

function menuTree(entries: ServedEntry[]): MenuNode {
  const nodeOf = (entry: ServedEntry): MenuNode => ({
    ...entry,
    children: {},
    childrenOrders: [],
  });
  const root = nodeOf({
    id: "",
    fullId: "",
    fullSlug: "",
    displayName: "",
    hasAccess: true,
  });
  const nodes = new Map(entries.map((entry) => [entry.fullId, nodeOf(entry)]));
  for (const [fullId, node] of nodes) {
    const parentId = fullId.split(".").slice(0, -1).join(".");
    (nodes.get(parentId) ?? root).children[node.id] = node;
  }
  for (const node of [root, ...nodes.values()])
    node.childrenOrders = Object.values(node.children)
      .sort(byOrder)
      .map(({ id }) => id);
  return root;
}

const isVisible = (entry: MenuEntry) => !entry.hidden;

async function siteLayout(caller: Caller) {
  const [servedPages, servedCategories] = await Promise.all([
    serveAll(caller, pages),
    serveAll(caller, categories),
  ]);
  const inMenu = [
    ...[...categories]
      .filter(([, entry]) => isVisible(entry))
      .map(([id]) => servedCategories.get(id)),
    ...[...pages]
      .filter(([, entry]) => isVisible(entry))
      .map(([slug]) => servedPages.get(slug)),
  ].filter((entry) => entry !== undefined);
  return {
    siteLayout: {
      pages: Object.fromEntries(servedPages),
      categories: Object.fromEntries(servedCategories),
      banners: [],
    },
    siteLayoutTree: menuTree(inMenu),
    quickActions: { categories: {}, actions: {} },
    modules: {},
    isOwner: caller.user?.owner === true,
  };
}

/** The page and menu routes the dashboard reads. */
export class PageRoutes extends Controller("/dms") {
  @Context() declare context: RequestContext;
  @TenantScopedModel(RoleModel) declare roles: RoleModel;
  @TenantScopedModel(TenantMemberModel) declare members: TenantMemberModel;
  @IfAuthUser() declare user: User | undefined;

  private caller(): Promise<Caller> {
    const tenantId = getRequestTenantId(this.context);
    return readCaller(this.user, this.members, this.roles, tenantId);
  }

  @Get("/permissions")
  async permissions() {
    return [...(await this.caller()).permissions];
  }

  @Get("/sitelayout")
  async siteLayout() {
    return siteLayout(await this.caller());
  }

  @Get("/page")
  async page(
    @Parameter("path", "query") path: QueryValue,
    @Parameter("shared", "query") shared: QueryValue,
  ) {
    const slug = `/${[path ?? ""]
      .flat()
      .join("")
      .replace(/^\/+|\/+$/g, "")}`;
    const page = pages.get(slug);
    const layoutOf = GetPageLayoutBySlug(slug);
    if (!page || !layoutOf) throw new HTTPResult(404, "error.page_not_found");
    const caller = await this.caller();
    const query = Object.fromEntries(this.context.url.searchParams);
    const layout = await withLayoutRequest(this.context, () =>
      layoutOf({
        user: this.user,
        memberModel: this.members,
        roleModel: this.roles,
        tenantId: getRequestTenantId(this.context),
        query,
      }),
    );
    return {
      route: await serve(caller, page),
      layout,
      navBadges: {},
      ...(shared !== "false" && { shared: await siteLayout(caller) }),
    };
  }
}

/** The sign-in page: a DMS page like any other, drawn by the dashboard's own component. */
@RegisterPage()
export class SignInPage extends PageController(
  "auth",
  {
    displayName: "$page.auth.login_title",
    urlSlug: "auth",
    publicAccess: true,
    hidden: true,
    category: pagesCategory,
  },
  EmptyLayout(),
) {
  static content = CustomComponent("DmsAuthLogin");
}
