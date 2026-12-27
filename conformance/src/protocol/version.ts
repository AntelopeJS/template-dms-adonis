/** The version of the DMS wire protocol this build speaks, `major.minor`. `conformance/PROTOCOL.md` says what each number promises. */
export const PROTOCOL_VERSION = "1.0";

/** The request header a dashboard names its own version in. The dashboard's server relays no other header of the browser than `x-dms-ui-*`. */
export const PROTOCOL_HEADER = "x-dms-ui-protocol";

/** The status and the `code` of a refusal: the precondition the dashboard sent in a header does not hold. */
export const PROTOCOL_MISMATCH_STATUS = 412;
export const PROTOCOL_MISMATCH = "dms_protocol_mismatch";

const majorOf = (version: string) => /^(\d+)\.\d+$/.exec(version)?.[1];

/** Whether a dashboard speaking `version` can read this server: the majors are equal. */
export function understands(version: string): boolean {
  const major = majorOf(version);
  return major !== undefined && major === majorOf(PROTOCOL_VERSION);
}
