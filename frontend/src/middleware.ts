import { auth } from "@/auth";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

const AUTH_PAGES = new Set(["/login", "/register"]);

/** Sends signed-out visitors to the login page, and signed-in users away from it. */
const redirectBySignInState = auth((req) => {
  const isLoggedIn = !!req.auth;
  const isAuthPage = AUTH_PAGES.has(req.nextUrl.pathname);

  if (!isLoggedIn && !isAuthPage) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  if (isLoggedIn && isAuthPage) {
    return NextResponse.redirect(new URL("/", req.url));
  }
  // Auth.js types this as a route handler, but Next.js calls it as middleware.
}) as unknown as (request: NextRequest, event: NextFetchEvent) => Promise<Response>;

/**
 * Checks every page request, without the renewed session cookie Auth.js adds to each reply. Next.js
 * preloads pages in the background, and a preload finishing just after a sign-out would put that
 * cookie back and sign the user in again. SessionProvider renews the session on each full page load.
 */
export default async function middleware(request: NextRequest, event: NextFetchEvent) {
  const response = await redirectBySignInState(request, event);
  response.headers.delete("set-cookie");
  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
