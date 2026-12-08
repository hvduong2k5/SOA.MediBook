import { Injectable } from "@nestjs/common";
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from "jose";
import type { JSONWebKeySet } from "jose";
import type { Request } from "express";
import { ApiError } from "../http.js";

export interface Grant {
  permission: string;
  scope: "SELF" | "ASSIGNED" | "BRANCH" | "GLOBAL";
  branchIds?: string[];
  doctorIds?: string[];
}

export interface Principal {
  sub: string;
  tokenUse: "access" | "service";
  grants: Grant[];
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class AuthService {
  private readonly local = process.env.PROVIDER_JWKS_JSON
    ? createLocalJWKSet(
        JSON.parse(process.env.PROVIDER_JWKS_JSON) as JSONWebKeySet,
      )
    : undefined;
  private readonly remote = process.env.PROVIDER_JWKS_URL
    ? createRemoteJWKSet(new URL(process.env.PROVIDER_JWKS_URL), {
        timeoutDuration: 2000,
      })
    : undefined;

  async authenticate(request: Request): Promise<Principal | undefined> {
    const header = request.header("Authorization");
    if (!header) return undefined;
    if (!header.startsWith("Bearer "))
      throw new ApiError(401, "INVALID_TOKEN", "Bearer token required");
    const keySet = this.remote ?? this.local;
    if (!keySet)
      throw new ApiError(
        503,
        "AUTH_UNAVAILABLE",
        "JWT verification is not configured",
      );
    try {
      const { payload } = await jwtVerify(header.slice(7), keySet, {
        algorithms: ["RS256"],
        issuer:
          process.env.PROVIDER_JWT_ISSUER ?? "https://identity.medibook.local",
        audience: ["medibook-api", "provider-service"],
        requiredClaims: ["sub", "iat", "exp", "jti", "tokenUse", "grants"],
      });
      const use = payload.tokenUse;
      const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      if (
        !["access", "service"].includes(String(use)) ||
        !audience.includes(
          use === "service" ? "provider-service" : "medibook-api",
        )
      ) {
        throw new Error("Token kind or audience differs");
      }
      if (use === "access" && !uuid.test(payload.sub!))
        throw new Error("User subject must be UUID v4");
      if (!Array.isArray(payload.grants)) throw new Error("Invalid grants");
      for (const grant of payload.grants) {
        if (
          !grant ||
          typeof grant.permission !== "string" ||
          !["SELF", "ASSIGNED", "BRANCH", "GLOBAL"].includes(grant.scope)
        )
          throw new Error("Invalid grant");
        for (const ids of [grant.branchIds, grant.doctorIds]) {
          if (
            ids !== undefined &&
            (!Array.isArray(ids) ||
              !ids.every((id) => typeof id === "string" && uuid.test(id)))
          ) {
            throw new Error("Invalid scope IDs");
          }
        }
      }
      return {
        sub: payload.sub!,
        tokenUse: use as Principal["tokenUse"],
        grants: payload.grants,
      };
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (code === "ERR_JWKS_TIMEOUT" || code === "ERR_JOSE_GENERIC" || error instanceof TypeError) {
        throw new ApiError(
          503,
          "AUTH_UNAVAILABLE",
          "JWT key service unavailable",
        );
      }
      throw new ApiError(401, "INVALID_TOKEN", "Invalid or expired token");
    }
  }

  require(
    principal: Principal | undefined,
    permissions: string[],
    any: boolean,
    service = false,
  ): Grant[] {
    if (!principal)
      throw new ApiError(401, "TOKEN_REQUIRED", "Authentication required");
    if (principal.tokenUse !== (service ? "service" : "access")) {
      throw new ApiError(
        403,
        "TOKEN_KIND_FORBIDDEN",
        "Token kind is not allowed",
      );
    }
    const grants = principal.grants.filter((grant) =>
      permissions.includes(grant.permission),
    );
    const satisfied = any
      ? grants.length > 0
      : permissions.every((p) => grants.some((g) => g.permission === p));
    if (!satisfied)
      throw new ApiError(403, "PERMISSION_DENIED", "Permission required");
    return grants;
  }
}
