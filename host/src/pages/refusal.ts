import type { JsonValue } from "@antelopejs/interface-dms/json";

interface Answering {
  status(code: number): { send(body: JsonValue): void };
}

/** An answer that ends a request: the member may not do this, or asked for something that is not there. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly body: string | Record<string, JsonValue>,
  ) {
    super(`Refused with ${status}`);
  }

  /** AdonisJS asks an error a controller threw to answer for itself. */
  handle(_: Refusal, { response }: { response: Answering }): void {
    response.status(this.status).send(this.body);
  }
}
