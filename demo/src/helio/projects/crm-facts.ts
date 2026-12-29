import type { Customer, Deal } from "../crm/database";
import { buildCustomers, buildDeals } from "../crm/fixtures";
import { perSeed } from "../shared/seed";

const customerMap = perSeed(
  (): Map<string, Customer> =>
    new Map(buildCustomers().map((row) => [row._id, row])),
);

const dealMap = perSeed(
  (): Map<string, Deal> => new Map(buildDeals().map((row) => [row._id, row])),
);

/** A seeded customer, or undefined for one created since (or unknown). */
export function findCustomerFacts(id: string): Customer | undefined {
  return customerMap().get(id);
}

export function customerFacts(id: string): Customer {
  const found = customerMap().get(id);
  if (!found) throw new Error(`Unknown Helio customer ${id}`);
  return found;
}

export function dealFacts(id: string): Deal {
  const found = dealMap().get(id);
  if (!found) throw new Error(`Unknown Helio deal ${id}`);
  return found;
}

/** Customers still active (not archived), the ones new work is sold to. */
export function activeCustomers(): Customer[] {
  return [...customerMap().values()].filter((row) => !row.isArchived);
}

export const isBusiness = (customer: Customer): boolean =>
  customer.kind === "business";
