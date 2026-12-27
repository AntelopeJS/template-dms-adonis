/**
 * What a package for one framework or one ORM is written with, such as
 * `@antelopejs/host-adonis`. An application does not import it.
 */
export {
  assertOwnWorkspace,
  type DmsRequest,
  namedRows,
  onlyRow,
  openPages,
  openRequest,
  type PagesOptions,
  type RowChange,
  runRequest,
} from "./dms";
export type { DeclaredRoute } from "./page";
export { type Condition, likeText, valuesOf } from "./rows";
