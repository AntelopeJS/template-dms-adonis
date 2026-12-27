import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

@Entity("vehicles")
export class Vehicle {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column("text", { name: "workspace_id" })
  workspaceId!: string;

  @Column("text")
  name!: string;

  @Column("text")
  plate!: string;

  @Column("integer")
  kilometres!: number;

  @Column("text")
  status!: string;
}
