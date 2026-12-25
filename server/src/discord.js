// filename: server/src/discord.js
// Discord OAuth and guild-member lookups. Tokens are only ever sent in
// Authorization headers or server-side form bodies, never put in URLs or logs.

import { OAUTH_SCOPES } from "./contract.js";
import { AuthError } from "./errors.js";

export class DiscordClient {
  constructor({
    clientId,
    clientSecret,
    guildId,
    roleId,
    authorizeUrl,
    tokenUrl,
    apiBaseUrl,
    redirectUri,
    timeoutMs = 5000,
    fetchImpl = globalThis.fetch,
    clock = Date.now,
  }) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.guildId = guildId;
    this.roleId = roleId;
    this.authorizeUrl = authorizeUrl;
    this.tokenUrl = tokenUrl;
    this.apiBaseUrl = apiBaseUrl.replace(/\/+$/, "");
    this.redirectUri = redirectUri;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
    this.clock = clock;
  }

  authorizationUrl({ state, codeChallenge }) {
    const url = new URL(this.authorizeUrl);
    url.searchParams.set("client_id", this.clientId);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", this.redirectUri);
    url.searchParams.set("scope", OAUTH_SCOPES);
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    return url.toString();
  }

  async #request(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let response;
      try {
        response = await this.fetchImpl(url, { ...options, signal: controller.signal });
      } catch {
        throw new AuthError("auth_unavailable", 503);
      }
      let data = null;
      const text = await response.text().catch(() => "");
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      return { response, data };
    } finally {
      clearTimeout(timer);
    }
  }

  async #tokenRequest(params, failureCode) {
    const { response, data } = await this.#request(this.tokenUrl, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        ...params,
      }).toString(),
    });
    if (!response.ok) {
      if (response.status >= 500) throw new AuthError("auth_unavailable", 503);
      throw new AuthError(failureCode, response.status === 400 ? 400 : 401);
    }
    if (
      !data ||
      typeof data.access_token !== "string" ||
      !data.access_token ||
      !Number.isFinite(Number(data.expires_in)) ||
      Number(data.expires_in) <= 0
    ) {
      throw new AuthError("auth_unavailable", 503);
    }
    const expiresInMs = Number(data.expires_in) * 1000;
    return {
      accessToken: data.access_token,
      refreshToken: typeof data.refresh_token === "string" && data.refresh_token ? data.refresh_token : null,
      accessTokenExpiresAt: this.clock() + expiresInMs,
      scope: typeof data.scope === "string" ? data.scope : null,
    };
  }

  async exchangeCode({ code, redirectUri, codeVerifier }) {
    try {
      return await this.#tokenRequest(
        {
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        },
        "oauth_failed",
      );
    } catch (error) {
      if (error instanceof AuthError && error.code === "auth_unavailable") throw error;
      throw new AuthError("oauth_failed", 400);
    }
  }

  async refreshAccessToken({ refreshToken }) {
    try {
      return await this.#tokenRequest(
        {
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        },
        "reauth_required",
      );
    } catch (error) {
      if (error instanceof AuthError) {
        if (error.code === "auth_unavailable") throw error;
        throw new AuthError("reauth_required", 401);
      }
      throw new AuthError("auth_unavailable", 503);
    }
  }

  async #bearerGet(path, accessToken) {
    const { response, data } = await this.#request(`${this.apiBaseUrl}${path}`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
      },
    });
    return { response, data };
  }

  async fetchMe(accessToken) {
    const { response, data } = await this.#bearerGet("/users/@me", accessToken);
    if (!response.ok) {
      if (response.status >= 500) throw new AuthError("auth_unavailable", 503);
      throw new AuthError("oauth_failed", 400);
    }
    if (!data || typeof data.id !== "string" || !/^\d{1,32}$/.test(data.id)) {
      throw new AuthError("oauth_failed", 400);
    }
    return data;
  }

  async fetchMember(accessToken) {
    const guild = encodeURIComponent(this.guildId);
    const { response, data } = await this.#bearerGet(`/users/@me/guilds/${guild}/member`, accessToken);
    if (response.status === 404) throw new AuthError("guild_required", 403);
    if (response.status === 401) throw new AuthError("oauth_failed", 400);
    if (response.status === 403) throw new AuthError("role_required", 403);
    if (!response.ok) {
      if (response.status >= 500) throw new AuthError("auth_unavailable", 503);
      throw new AuthError("auth_unavailable", 503);
    }
    if (!data || !Array.isArray(data.roles)) throw new AuthError("oauth_failed", 400);
    return data;
  }

  hasRole(member) {
    return Array.isArray(member?.roles) && member.roles.includes(this.roleId);
  }

  isPending(member) {
    return member?.pending === true;
  }
}
