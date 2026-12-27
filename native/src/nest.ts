import type { IncomingMessage, ServerResponse } from "node:http";
import {
  applyDecorators,
  type CallHandler,
  createParamDecorator,
  type DynamicModule,
  type ExecutionContext,
  HttpException,
  Inject,
  Module,
  type NestInterceptor,
  type OnApplicationBootstrap,
  RequestMethod,
  SetMetadata,
  type Type,
  UseInterceptors,
} from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import {
  DiscoveryModule,
  DiscoveryService,
  MetadataScanner,
  Reflector,
} from "@nestjs/core";
import { catchError, from, mergeMap, Observable, throwError } from "rxjs";
import { z } from "zod";
import {
  type DmsRequest,
  openPages,
  openRequest,
  type PagesOptions,
  runRequest,
  type DeclaredRoute,
} from "@antelopejs/host/framework";
import { type Action, type Page, Refusal } from "@antelopejs/host/pages";

const CHECK = Symbol("dms:check");
const PAGES = Symbol("dms:pages");
const OPTIONS = Symbol("dms:options");
const requests = new WeakMap<object, DmsRequest>();

class CanInterceptor implements NestInterceptor {
  constructor(
    private readonly page: Page,
    private readonly action: Action,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const message = http.getRequest<IncomingMessage & { body: unknown }>();
    const reply = http.getResponse<ServerResponse>();
    const { body } = message;
    return from(
      openRequest(this.page, this.action, { message, reply, body }),
    ).pipe(
      mergeMap((request) => {
        requests.set(message, request);
        return new Observable((answer) =>
          runRequest(request, () => next.handle().subscribe(answer)),
        );
      }),
      catchError((error: Error) =>
        throwError(() =>
          error instanceof Refusal
            ? new HttpException(error.body, error.status)
            : error,
        ),
      ),
    );
  }
}

/** Decorator of a route: lets in the members who hold `action` on the page. */
export const Can = (page: Page, action: Action) =>
  applyDecorators(
    SetMetadata(CHECK, { page, action }),
    UseInterceptors(new CanInterceptor(page, action)),
  );

/** Parameter of a route: what `Can` checked and read. */
export const Dms = createParamDecorator(
  (_: undefined, context: ExecutionContext) =>
    requests.get(context.switchToHttp().getRequest<IncomingMessage>()),
);

const Methods = z.custom<Record<string, Function>>();

const join = (...parts: string[]) =>
  `/${parts
    .flatMap((part) => part.split("/"))
    .filter(Boolean)
    .join("/")}`;

/** Adds the pages to the dashboard, once the application knows its controllers. It does not start when a route of a page is open to everyone. */
@Module({ imports: [DiscoveryModule] })
export class DmsPagesModule implements OnApplicationBootstrap {
  constructor(
    @Inject(PAGES) private readonly pages: Page[],
    @Inject(OPTIONS) private readonly options: PagesOptions,
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
  ) {}

  static forRoot(pages: Page[], options: PagesOptions = {}): DynamicModule {
    return {
      module: DmsPagesModule,
      providers: [
        { provide: PAGES, useValue: pages },
        { provide: OPTIONS, useValue: options },
      ],
    };
  }

  onApplicationBootstrap(): Promise<void> {
    return openPages(this.pages, this.routes(), this.options);
  }

  private routes(): DeclaredRoute[] {
    const scanner = new MetadataScanner();
    const metadata = new Reflector();
    const pathsOf = (target: Type | Function) =>
      [metadata.get<string | string[]>(PATH_METADATA, target)].flat();
    return this.discovery.getControllers().flatMap(({ metatype }) => {
      if (!metatype) return [];
      const prototype = Methods.parse(metatype.prototype);
      return scanner.getAllMethodNames(prototype).flatMap((name) => {
        const { [name]: handler } = prototype;
        if (!handler) return [];
        const method = metadata.get<RequestMethod | undefined>(
          METHOD_METADATA,
          handler,
        );
        if (method === undefined) return [];
        const check = metadata.get<DeclaredRoute["check"]>(CHECK, handler);
        return pathsOf(metatype).flatMap((base) =>
          pathsOf(handler).map((path) => ({
            method: RequestMethod[method],
            path: join(base, path),
            check,
          })),
        );
      });
    });
  }
}
