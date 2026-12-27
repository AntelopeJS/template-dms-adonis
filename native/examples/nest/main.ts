import "reflect-metadata";
import path from "node:path";
import {
  Controller,
  Get,
  Headers,
  Module,
  Param,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { InjectDataSource, TypeOrmModule } from "@nestjs/typeorm";
import { conformanceModules } from "dms-conformance/modules";
import { DmsNestModule } from "dms-conformance/nest-module";
import { DmsPagesModule } from "dms-native/nest";
import { track } from "dms-native/typeorm";
import { DataSource } from "typeorm";
import { Vehicle } from "./vehicle.entity";
import { VehiclesController } from "./vehicles.controller";
import { vehicles } from "./vehicles.page";

const PAGE_SIZE = 10;

/** What the suite asks of the application itself: writes made outside a route of the page, and the list without the DMS. */
@Controller("own")
class OwnController {
  constructor(@InjectDataSource() private readonly source: DataSource) {}

  /** The list of the page written by hand, behind a session kept in the application's database. */
  @Get("listed")
  async listed(@Headers("authorization") authorization = "") {
    const [session] = await this.source.query<{ workspace_id: string }[]>(
      "SELECT workspace_id FROM app_sessions WHERE token = $1",
      [authorization.replace("Bearer ", "")],
    );
    if (!session) throw new UnauthorizedException();
    const [results, total] = await this.source
      .getRepository(Vehicle)
      .findAndCount({
        where: { workspaceId: session.workspace_id },
        order: { name: "ASC" },
        take: PAGE_SIZE,
      });
    return { results, total };
  }

  @Post("service/:id")
  async service(@Param("id") id: string) {
    const rows = this.source.getRepository(Vehicle);
    const vehicle = await rows.findOneByOrFail({ id });
    return rows.save(rows.merge(vehicle, { status: "workshop" }));
  }

  @Post("undone/:id")
  async undone(@Param("id") id: string) {
    await this.source
      .transaction(async (manager) => {
        const vehicle = await manager.findOneByOrFail(Vehicle, { id });
        await manager.save(
          manager.merge(Vehicle, vehicle, { status: "workshop" }),
        );
        throw new Error("undone");
      })
      .catch(() => undefined);
  }
}

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: "postgres",
      url: process.env.DATABASE_URL,
      entities: [Vehicle],
    }),
    TypeOrmModule.forFeature([Vehicle]),
    DmsNestModule.forRoot({
      modules: conformanceModules({ pages: false }),
      cors: { allowedOrigins: [process.env.DMS_CLIENT_BASE_URL ?? ""] },
      runtime: {
        dev: false,
        env: "production",
        projectPath: path.dirname(
          require.resolve("dms-conformance/package.json"),
        ),
      },
    }),
    DmsPagesModule.forRoot([vehicles], {
      keepsAccessFor: Number(process.env.DMS_KEEPS_ACCESS_FOR ?? 0),
    }),
  ],
  controllers: [VehiclesController, OwnController],
})
class ApplicationModule {}

async function main(): Promise<void> {
  const app = await NestFactory.create(ApplicationModule, {
    logger: ["error", "warn"],
  });
  app.enableShutdownHooks();
  track(app.get(DataSource), Vehicle, vehicles);
  await app.listen(Number(process.env.PORT), "127.0.0.1");
}

void main();
