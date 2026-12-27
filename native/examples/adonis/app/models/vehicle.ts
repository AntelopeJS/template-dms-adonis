import { BaseModel, column } from "@adonisjs/lucid/orm";
import { track } from "@antelopejs/host-adonis/lucid";
import { vehicles } from "../pages/vehicles.js";

export default class Vehicle extends BaseModel {
  @column({ isPrimary: true })
  declare id: string;

  @column()
  declare workspaceId: string;

  @column()
  declare name: string;

  @column()
  declare plate: string;

  @column()
  declare kilometres: number;

  @column()
  declare status: string;
}

track(Vehicle, vehicles);
