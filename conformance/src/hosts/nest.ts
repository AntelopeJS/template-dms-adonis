import "reflect-metadata";
import path from "node:path";
import { Body, Controller, Get, Module, Post } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { conformanceModules } from "../modules";
import { DmsNestModule } from "./dms-nest-module";

/** Routes of the application itself, beside those of the DMS. */
@Controller()
class OwnController {
  /** The body parser of NestJS reads this body. */
  @Post("own/echo")
  echo(@Body() body: Record<string, number>) {
    return { nest: body };
  }

  /** `probe.ts` answers this address too, with `/probe/order/:any`. */
  @Get("probe/order/own")
  shared() {
    return { route: "nest" };
  }
}

@Module({
  imports: [
    DmsNestModule.forRoot({
      modules: conformanceModules(),
      cors: { allowedOrigins: [process.env.DMS_CLIENT_BASE_URL ?? ""] },
      runtime: {
        dev: false,
        env: "production",
        projectPath: path.join(__dirname, "../.."),
      },
    }),
  ],
  controllers: [OwnController],
})
class ApplicationModule {}

/** A third host of the contract: a NestJS application, with the same modules and the same `@antelopejs/host` as AdonisJS. */
async function main(): Promise<void> {
  const app = await NestFactory.create(ApplicationModule, {
    logger: ["error", "warn"],
  });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT), "127.0.0.1");
}

void main();
