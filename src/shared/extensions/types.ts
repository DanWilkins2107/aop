/** An extension on the extensions page: in AOP's catalogue, installed, or both. */
export interface ExtensionView {
  /** Its ID, which is its folder's name. */
  name: string;
  /** Null when it isn't in the catalogue, as is `url`. */
  description: string | null;
  /** The page of its repo, or of its folder in the repo. */
  url: string | null;
  /** Null when `config.yaml` doesn't list it. */
  installed: InstalledExtension | null;
}

interface InstalledExtension {
  path: string;
  /** The parts of AOP it adds to, such as `web`. Empty if it isn't built. */
  entries: string[];
  /** Why it isn't in the latest build, or null if it is. */
  problem: string | null;
}
