import type { BrowserContext, Page, Response } from "playwright-core";
import { DEMO_ACCOUNTS } from "../page/seed";

/** What a person gets when the dashboard opens a page. */
export interface PageView {
  address: string;
  text: string;
  /** Every call the page made and its status, once each, in alphabetical order. */
  calls: string[];
  /** What the browser reported: a script that threw, a console error, a request that failed. */
  errors: string[];
}

/** The page has settled when it has asked for nothing during this time. */
const QUIET_MS = 700;
const SETTLE_TIMEOUT_MS = 20_000;
/** The dashboard marks the page when its script has taken over. A page that is quiet before then has not started. */
const READY = "html[data-dms-ready]";
/** A connection that stays open, so it never counts as an answer the page waits for. */
const REALTIME = "/api/realtime/";
/** The dashboard reads the menu again when its realtime connection opens, which may be after the page has settled. */
const MENU = "/dms/sitelayout";

/**
 * What differs between two runs of the same host: identifiers, times,
 * durations, and the rows stored, which grow with each logged request. Where a
 * module comes from differs between the hosts, as `host/HOST.md` says.
 */
const VOLATILE: Array<[pattern: RegExp, name: string]> = [
  [/\b[0-9a-f]{24}\b/g, "<id>"],
  [/\b\d{1,2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:\s?[AP]M)?\b/g, "<time>"],
  [/\b\d+(?:\.\d+)? ms\b/g, "<duration>"],
  [/\b\d+ rows\b/g, "<rows>"],
  [/^(?:npm|Local)$/gm, "<source>"],
  [
    /\b\d+ (?:s|seconds?|minutes?) ago\b|\bjust now\b|\bnow\b/gi,
    "<a moment ago>",
  ],
];

const stable = (text: string) =>
  VOLATILE.reduce(
    (kept, [pattern, name]) => kept.replaceAll(pattern, name),
    text,
  );

const callOf = (response: Response) => {
  const { pathname, searchParams } = new URL(response.url());
  const parameters = [...new Set(searchParams.keys())].sort().join("&");
  return stable(
    `${response.request().method()} ${pathname}?${parameters} ${response.status()}`,
  );
};

/** A member who uses the dashboard in a browser. */
export class Visitor {
  private constructor(
    private readonly origin: string,
    readonly page: Page,
  ) {}

  /** Signs in through the form, as a person does. */
  static async signIn(
    context: BrowserContext,
    origin: string,
    who: keyof typeof DEMO_ACCOUNTS,
    password: string,
  ): Promise<Visitor> {
    const page = await context.newPage();
    const visitor = new Visitor(origin, page);
    await visitor.open("/auth");
    await page.locator("input[type=email]").fill(DEMO_ACCOUNTS[who].email);
    await page.locator("input[type=password]").fill(password);
    await page.keyboard.press("Enter");
    await page.waitForURL(({ pathname }) => !pathname.startsWith("/auth"));
    await visitor.open("/");
    return visitor;
  }

  /**
   * Opens an address and returns what the page shows once it has settled. It
   * leaves the page before first: one that refreshes itself, as the request log
   * does, would add its calls to this one's.
   */
  async open(address: string): Promise<PageView> {
    const { page } = this;
    const calls = new Set<string>();
    const errors: string[] = [];
    let waiting = 0;
    let quietSince = Date.now();
    const isCounted = (url: string) =>
      url.startsWith(this.origin) && !url.includes(REALTIME);
    const ended = () => {
      waiting -= 1;
      quietSince = Date.now();
    };
    page.removeAllListeners();
    await page.goto("about:blank");
    page.on("request", (request) => {
      if (isCounted(request.url())) waiting += 1;
    });
    page.on("requestfinished", (request) => {
      if (isCounted(request.url())) ended();
    });
    page.on("requestfailed", (request) => {
      if (!isCounted(request.url())) return;
      ended();
      errors.push(`${request.url()} ${request.failure()?.errorText ?? ""}`);
    });
    page.on("response", (response) => {
      const url = response.url();
      if (!isCounted(url) || url.endsWith(MENU)) return;
      if (/\/(?:api|dms|auth)\//.test(url)) calls.add(callOf(response));
    });
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto(this.origin + address);
    await page.locator(READY).waitFor({ state: "attached" });
    quietSince = Date.now();
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    while (waiting > 0 || Date.now() - quietSince < QUIET_MS) {
      if (Date.now() > deadline) {
        errors.push(`still loading after ${SETTLE_TIMEOUT_MS} ms`);
        break;
      }
      await page.waitForTimeout(100);
    }
    return {
      address: page.url().replace(this.origin, ""),
      text: stable(await page.locator("body").innerText()),
      calls: [...calls].sort(),
      errors: errors.map(stable),
    };
  }
}
