import {
  createHmac,
  createSecretKey,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  Controller,
  Get,
  HTTPResult,
  IsHTTPResult,
  JSONBody,
  Parameter,
  Post,
} from "@antelopejs/interface-api";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import {
  GetModel,
  Model,
  toDatabase,
} from "@antelopejs/interface-database-decorators";
import {
  AuthRawUser,
  createSession,
  generateAccessToken,
  generateRefreshToken,
  sanitizeUser,
  type TenantTokenInput,
  validateRefreshToken,
} from "@antelopejs/interface-dms/auth";
import {
  normalizeEmail,
  SessionModel,
  User,
  UserModel,
} from "@antelopejs/interface-dms/auth/db";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import { sign, verify } from "jsonwebtoken";
import { z } from "zod";

const ACCESS_LIFETIME_MS = 60 * 60 * 1000;
const REFRESH_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const ALGORITHM = "HS256";
const INVALID_SESSION = "$dms.refusals.auth.invalid_session_token";

/** Columns of a user no answer may carry; the DMS lists the same ones. */
const PRIVATE_USER_KEYS = [
  "_internal",
  "validationToken",
  "validationRequestedAt",
  "forgotPasswordRequestedAt",
  "forgotPasswordToken",
  "authKey",
  "twoFactorSecret",
  "twoFactorPendingSecret",
  "twoFactorTotpLastStep",
  "twoFactorBackupCodes",
  "twoFactorEmailCode",
  "twoFactorEmailCodeRequestedAt",
];

const SessionClaims = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  sessionId: z.string().min(1),
  purpose: z.enum(["access", "refresh"]),
  jti: z.string().optional(),
  iat: z.number(),
  exp: z.number(),
  key: z.string(),
});

type SessionClaims = z.infer<typeof SessionClaims>;
type BoundClaims = Omit<SessionClaims, "key">;

const refuse = (status: number, message: string) =>
  new HTTPResult(status, message);

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw refuse(400, "error.invalid_body");
  return parsed.data;
}

/** Signs and reads the session tokens of the DMS, in its own format: one opens a session on either host. */
function sessionTokens(jwtSecret: string) {
  const instanceKey = createSecretKey(`2:${jwtSecret}`, "utf8");

  const macOf = (authKey: string, claims: BoundClaims) => {
    const { id, purpose, tenantId, sessionId, jti = null, iat, exp } = claims;
    const bound = [id, purpose, tenantId, sessionId, jti, iat, exp];
    const key = createSecretKey(`1:${authKey}:${jwtSecret}`, "utf8");
    return createHmac("sha256", key)
      .update(JSON.stringify(bound))
      .digest("base64url");
  };

  const claimsOf = (token: string): SessionClaims | undefined => {
    try {
      const payload = verify(token, instanceKey, { algorithms: [ALGORITHM] });
      return SessionClaims.safeParse(payload).data;
    } catch {
      return undefined;
    }
  };

  const issue = (
    user: User,
    {
      sessionId,
      ...claims
    }: Pick<BoundClaims, "tenantId" | "purpose" | "jti"> &
      Partial<Pick<BoundClaims, "sessionId">>,
    lifetimeMs: number,
  ) => {
    if (!sessionId) throw new Error("A token needs a session");
    const iat = Math.floor(Date.now() / 1000);
    const payload = {
      ...claims,
      sessionId,
      id: user._id,
      iat,
      exp: iat + lifetimeMs / 1000,
    };
    const token = sign(
      { ...payload, key: macOf(user.authKey, payload) },
      instanceKey,
      { algorithm: ALGORITHM },
    );
    return { token, expiresIn: lifetimeMs };
  };

  const userOf = async (
    token: string,
    purpose: SessionClaims["purpose"],
  ): Promise<{ user: User; claims: SessionClaims }> => {
    const claims = claimsOf(token);
    if (claims?.purpose !== purpose) throw refuse(401, INVALID_SESSION);
    const [user, session] = await Promise.all([
      GetModel(UserModel).get(claims.id),
      GetModel(SessionModel).get(claims.sessionId),
    ]);
    if (!user) throw refuse(401, INVALID_SESSION);
    const expected = Buffer.from(macOf(user.authKey, claims));
    const given = Buffer.from(claims.key);
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      throw refuse(401, INVALID_SESSION);
    if (session?.userId !== String(user._id))
      throw refuse(401, "error.session_expired");
    return { user, claims };
  };

  return { claimsOf, issue, userOf };
}

/** The `interface-dms/auth` contract, over the DMS's own user and session tables. */
export function authImplementation(jwtSecret: string) {
  const { claimsOf, issue, userOf } = sessionTokens(jwtSecret);

  const authenticate = (token: string | undefined): TenantTokenInput => {
    if (!token) throw refuse(401, "$dms.refusals.auth.no_token_provided");
    const claims = claimsOf(token);
    if (!claims) throw refuse(401, INVALID_SESSION);
    return { ...claims, rawToken: token };
  };

  const validate = async (data: TenantTokenInput) =>
    (await userOf(data.rawToken, "access")).user;

  return {
    internal: {
      AuthUserAuthenticator: authenticate,
      IfAuthUserAuthenticator: (token: string | undefined) => {
        const claims = token ? claimsOf(token) : undefined;
        return token && claims ? { ...claims, rawToken: token } : undefined;
      },
      AuthRawUserValidator: validate,
      AuthUserValidator: validate,
      IfAuthUserValidator: async (data: TenantTokenInput | undefined) => {
        if (!data) return undefined;
        try {
          return await validate(data);
        } catch (error) {
          if (IsHTTPResult(error)) return undefined;
          throw error;
        }
      },
      AuthOwnerOnlyValidator: async (data: TenantTokenInput) => {
        const user = await validate(data);
        if (!user.owner) throw refuse(403, "$dms.refusals.auth.owner_only");
        return user;
      },
    },
    generateAccessToken: (tenantId: string, user: User, sessionId?: string) =>
      issue(
        user,
        { tenantId, sessionId, purpose: "access" },
        ACCESS_LIFETIME_MS,
      ),
    generateRefreshToken: (tenantId: string, user: User, sessionId?: string) =>
      issue(
        user,
        { tenantId, sessionId, purpose: "refresh", jti: randomUUID() },
        REFRESH_LIFETIME_MS,
      ),
    validateRefreshToken: async (token: string) =>
      (await userOf(token, "refresh")).claims,
    sanitizeUser: (user: User): Partial<User> => {
      const visible = toDatabase(user);
      for (const key of PRIVATE_USER_KEYS) Reflect.deleteProperty(visible, key);
      return visible;
    },
    ParseUserAgent: () => ({
      browserName: "",
      browserVersion: "",
      osName: "",
      osVersion: "",
      deviceType: "desktop" as const,
    }),
  };
}

const LoginBody = z.object({ email: z.string(), password: z.string() });
const TokenBody = z.object({ token: z.string() });

/** The session routes the dashboard's own server calls. */
export class AuthController extends Controller("/api/auth") {
  @Model(UserModel) declare users: UserModel;
  @Model(SessionModel) declare sessions: SessionModel;
  @Parameter("user-agent", "header") declare userAgent: string | undefined;

  @Post("/login")
  async login(@JSONBody() body: unknown) {
    const { email, password } = parseBody(LoginBody, body);
    const user = await this.users.getByEmail(normalizeEmail(email));
    const isValid = await (user ?? new User()).testHashAsync(
      "password",
      password,
    );
    if (!user || !isValid) throw refuse(401, "error.invalid_credentials");
    if (user.twoFactorMethods?.length > 0)
      throw refuse(501, "error.two_factor_not_served");
    const membership = await GetModel(
      TenantMemberModel,
      CROSS_INSTANCE,
    ).getOldestByUser(user._id);
    if (!membership) throw refuse(403, "error.not_a_member");
    const { tenantId } = membership;
    const sessionId = await createSession(
      this.sessions,
      user._id,
      this.userAgent ?? "",
      "",
    );
    const refresh = await generateRefreshToken(tenantId, user, sessionId);
    await this.sessions.replaceRefreshToken(sessionId, refresh.token);
    return {
      ...(await tokenAnswer(tenantId, user, sessionId, refresh.token)),
      user: await sanitizeUser(user),
    };
  }

  @Post("/refresh")
  async refresh(@JSONBody() body: unknown) {
    const { token } = parseBody(TokenBody, body);
    const { id, tenantId, sessionId } = await validateRefreshToken(token);
    const user = await this.users.get(id);
    if (!user || !sessionId) throw refuse(401, "error.invalid_token");
    const members = GetModel(TenantMemberModel, tenantId);
    if (!user.owner && !(await members.existsByUser(id)))
      throw refuse(403, "error.not_a_member");
    const next = await generateRefreshToken(tenantId, user, sessionId);
    const current = await this.sessions.rotateRefreshToken(
      sessionId,
      token,
      next.token,
    );
    if (!current) throw refuse(401, "error.session_expired");
    return tokenAnswer(tenantId, user, sessionId, current);
  }

  @Post("/logout")
  async logout(@AuthRawUser() user: User, @JSONBody() body: unknown) {
    const { token } = parseBody(TokenBody, body);
    const claims = await validateRefreshToken(token);
    if (claims.id !== String(user._id) || !claims.sessionId)
      throw refuse(401, "error.invalid_token");
    await this.sessions.delete(claims.sessionId);
    return new HTTPResult(204);
  }

  @Get("/me")
  me(@AuthRawUser() user: User) {
    return sanitizeUser(user);
  }
}

async function tokenAnswer(
  tenantId: string,
  user: User,
  sessionId: string,
  refreshToken: string,
) {
  const access = await generateAccessToken(tenantId, user, sessionId);
  return {
    token_type: "Bearer",
    access_token: access.token,
    expires_in: access.expiresIn,
    refresh_token: refreshToken,
  };
}
