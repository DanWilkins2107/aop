// The extensions AOP knows of, for the extensions page. To list one, add it here.

interface CatalogueEntry {
  /** Reserved: an installed extension whose folder has this name is taken to be this one. */
  id: string;
  description: string;
  repo: `https://github.com/${string}/${string}`;
  /** Its folder in the repo, or null if it's the whole repo. Either way, the last part of the path is `id`. */
  folder: string | null;
}

export const EXTENSION_CATALOGUE: readonly CatalogueEntry[] = [
  {
    id: "pr-evidence",
    description: "Review agents' screenshots, recordings and prototypes on a node's page. Not safe with a sandbox yet.",
    repo: "https://github.com/DanWilkins2107/aop-extensions",
    folder: "pr-evidence",
  },
  {
    id: "retry-at",
    description: "Pause every agent, then restart all work at a time you pick, such as when a rate limit resets.",
    repo: "https://github.com/DanWilkins2107/aop-extensions",
    folder: "retry-at",
  },
];
