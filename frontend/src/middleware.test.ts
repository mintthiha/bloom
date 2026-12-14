import { NextRequest, NextResponse, type NextFetchEvent } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type SignInCheck = (request: NextRequest & { auth: unknown }) => Response | undefined;

const { sessionMock } = vi.hoisted(() => ({ sessionMock: { current: null as unknown } }));

// Like Auth.js, runs the sign-in check with the session attached and renews the session cookie.
vi.mock("@/auth", () => ({
  auth: (checkSignIn: SignInCheck) => async (request: NextRequest) => {
    const requestWithSession = Object.assign(request, { auth: sessionMock.current });
    const response = checkSignIn(requestWithSession) ?? NextResponse.next();
    response.headers.append("set-cookie", "authjs.session-token=renewed; Path=/; HttpOnly");
    return response;
  },
}));

import middleware from "./middleware";

/** Runs the middleware for a page the browser asks for. */
function requestPage(path: string) {
  const request = new NextRequest(`http://localhost:3000${path}`);
  return middleware(request, {} as NextFetchEvent);
}

beforeEach(() => {
  sessionMock.current = { user: { id: "user-1" } };
});

describe("middleware", () => {
  it("never renews the session cookie, so a late page reply can't undo a sign-out", async () => {
    const response = await requestPage("/categories");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(response.headers.get("location")).toBeNull();
  });

  it("sends signed-out visitors to the login page", async () => {
    sessionMock.current = null;
    const response = await requestPage("/categories");
    expect(response.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("lets signed-out visitors open the login page", async () => {
    sessionMock.current = null;
    const response = await requestPage("/login");
    expect(response.headers.get("location")).toBeNull();
  });

  it("sends signed-in users away from the login page", async () => {
    const response = await requestPage("/login");
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
  });
});
