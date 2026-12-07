import { AxiosError, AxiosResponse } from "axios";

import {
  describeSsoTransportError,
  safeTransportCode,
  SSO_TIMEOUT_MESSAGE,
} from "./sso-transport-error";

function httpError(data: unknown) {
  return new AxiosError(
    SSO_TIMEOUT_MESSAGE,
    "ETIMEDOUT",
    undefined,
    undefined,
    { status: 400, data } as AxiosResponse,
  );
}

describe("describeSsoTransportError", () => {
  it.each([
    "INVALID_SERVICE",
    "INVALID_TIMESTAMP",
    "INVALID_SIGN",
    "INVALID_CODE",
    "TOKEN_SERVICE_MISMATCH",
    "TOKEN_EXPIRED",
  ])("prefers the HTTP response and retains the upstream reason %s", code => {
    expect(
      describeSsoTransportError(httpError({ code, message: "secret" })),
    ).toStrictEqual({ kind: "http_response", ssoErrorCode: code });
  });

  it.each([
    "plain secret body",
    null,
    { code: "unknown-secret" },
    { code: ["INVALID_CODE"] },
    { error: { code: "INVALID_CODE" } },
    Object.create({ code: "TOKEN_EXPIRED" }),
    {
      get code() {
        throw new Error("must not read accessor");
      },
    },
  ])("omits unrecognized response data %#", data => {
    expect(describeSsoTransportError(httpError(data))).toStrictEqual({
      kind: "http_response",
    });
  });

  it("detects a native connection reset while reading an HTTP 200 response", () => {
    const native = Object.assign(new Error("socket closed"), {
      code: "ECONNRESET",
    });
    const error = AxiosError.from(native, undefined, undefined, undefined, {
      status: 200,
    } as AxiosResponse);
    expect(describeSsoTransportError(error)).toStrictEqual({
      kind: "network_error",
      cause: { code: "ECONNRESET" },
    });
  });

  it.each([
    [199, "http_response"],
    [200, "unknown"],
    [299, "unknown"],
    [300, "http_response"],
    [403, "http_response"],
  ])(
    "uses HTTP %i to distinguish rejection from an unexplained body failure",
    (status, kind) => {
      const error = new AxiosError(
        "stream has been aborted",
        "ERR_BAD_RESPONSE",
        undefined,
        undefined,
        { status } as AxiosResponse,
      );
      expect(describeSsoTransportError(error)).toStrictEqual({ kind });
    },
  );

  it("retains a marked client timeout after receiving HTTP 200 headers", () => {
    const error = new AxiosError(
      SSO_TIMEOUT_MESSAGE,
      "ECONNABORTED",
      undefined,
      undefined,
      { status: 200 } as AxiosResponse,
    );
    expect(describeSsoTransportError(error)).toStrictEqual({
      kind: "client_timeout",
    });
  });

  it.each([
    [SSO_TIMEOUT_MESSAGE, "ECONNABORTED", "client_timeout"],
    [SSO_TIMEOUT_MESSAGE, "ETIMEDOUT", "client_timeout"],
    [SSO_TIMEOUT_MESSAGE, "ERR_NETWORK", "unknown"],
    ["timeout", "ECONNABORTED", "unknown"],
    ["", "ETIMEDOUT", "unknown"],
  ])(
    "requires the client marker and a timeout code %#",
    (message, code, kind) => {
      expect(
        describeSsoTransportError(new AxiosError(message, code)),
      ).toStrictEqual({ kind });
    },
  );

  it("keeps the native error code and syscall while discarding the hostname", () => {
    const cause = Object.assign(new Error("lookup private.hostname"), {
      code: "ENOTFOUND",
      syscall: "getaddrinfo",
      hostname: "private.hostname",
    });
    expect(describeSsoTransportError(AxiosError.from(cause))).toStrictEqual({
      kind: "network_error",
      cause: { code: "ENOTFOUND", syscall: "getaddrinfo" },
    });
  });

  it.each([
    new SyntaxError("not a network failure"),
    Object.assign(new Error("redirect loop"), {
      code: "ERR_FR_TOO_MANY_REDIRECTS",
    }),
    Object.assign(new Error("bad configuration"), { code: "ERR_BAD_OPTION" }),
  ])("retains unknown for a non-network native error %#", cause => {
    expect(describeSsoTransportError(AxiosError.from(cause))).toStrictEqual({
      kind: "unknown",
    });
  });

  it("classifies a native TLS error by code alone", () => {
    const cause = Object.assign(new Error("private certificate metadata"), {
      code: "CERT_HAS_EXPIRED",
    });
    expect(describeSsoTransportError(AxiosError.from(cause))).toStrictEqual({
      kind: "network_error",
      cause: { code: "CERT_HAS_EXPIRED" },
    });
  });

  it("recognizes an attempted connection without a known aggregate code", () => {
    const native = new AggregateError([
      { syscall: "connect", code: "unlisted" },
    ]);
    expect(describeSsoTransportError(AxiosError.from(native))).toStrictEqual({
      kind: "network_error",
      cause: { code: "UNRECOGNIZED" },
      attempts: [{ code: "UNRECOGNIZED", syscall: "connect" }],
      omittedAttempts: 0,
    });
  });

  it("bounds aggregate attempts and copies only allowlisted fields", () => {
    const errors = [
      {
        code: "ETIMEDOUT",
        syscall: "connect",
        address: "192.0.2.1",
        port: 443,
      },
      { code: "ENETUNREACH", syscall: "connect", address: "2001:db8::1" },
      { code: "secret", syscall: "secret", address: "private.hostname" },
      undefined,
      new Error("fifth item"),
      new Error("sixth item"),
    ];
    const native = Object.assign(new AggregateError(errors, "raw message"), {
      code: "ETIMEDOUT",
      headers: { Authorization: "secret" },
    });
    expect(describeSsoTransportError(AxiosError.from(native))).toStrictEqual({
      kind: "network_error",
      cause: { code: "ETIMEDOUT" },
      attempts: [
        { code: "ETIMEDOUT", syscall: "connect", addressFamily: "IPv4" },
        { code: "ENETUNREACH", syscall: "connect", addressFamily: "IPv6" },
        { code: "UNRECOGNIZED" },
        { code: "UNRECOGNIZED" },
      ],
      omittedAttempts: 2,
    });
  });

  it("ignores a nested cycle in errors", () => {
    const native = new AggregateError([], "secret");
    native.errors.push(native);
    expect(describeSsoTransportError(AxiosError.from(native))).toStrictEqual({
      kind: "unknown",
    });
  });

  it("never coerces a transport code into a string", () => {
    expect(safeTransportCode({ toString: () => "ECONNRESET" })).toBe(
      "UNRECOGNIZED",
    );
    expect(safeTransportCode("ECONNRESET")).toBe("ECONNRESET");
  });
});
