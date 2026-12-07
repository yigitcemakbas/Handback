import { useEffect, useState } from "react";

/**
 * Minimal hash router: `#/lease/3` -> ["lease", "3"].
 * Hash routing keeps the app a pure static site (no server rewrites needed),
 * and keeps offer payloads out of server logs.
 */
export function useRoute(): string[] {
  const read = () => window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => {
      setRoute(read());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

export function navigate(path: string) {
  window.location.hash = path.startsWith("/") ? path : `/${path}`;
}
