const standaloneRoots = [
  "/marketing",
  "/customer", "/website", "/login", "/signup", "/workspaces", "/subscribe", "/join",
  "/forgot-password", "/accept-invitation", "/update-password",
  "/auth", "/access-denied", "/privacy", "/terms", "/data-deletion",
];

/** Standalone pages never render the CRM sidebar or workspace tools. */
export function isStandaloneRoute(href: string) {
  const pathname = href.split(/[?#]/, 1)[0];
  if (standaloneRoots.some(root => pathname === root || pathname.startsWith(`${root}/`))) return true;
  if (pathname !== "/customer-portal/pages" && pathname !== "/customer-portal/pages/") return false;

  const params = new URLSearchParams(href.slice(pathname.length).split("#", 1)[0]);
  const modes = params.getAll("mode");
  const pages = params.getAll("page");
  return modes.length === 1 && modes[0] === "preview" && pages.length === 1 && /^[a-zA-Z0-9_-]{1,64}$/.test(pages[0]);
}
