// Files that by their name hold keys. The same list as `is_secret` in `src-tauri/src/review.rs`; a test compares them.
export const ENDS = [".env", ".pem", ".p8", ".key", ".p12", ".pfx", ".jks", ".keystore", ".ppk", ".kdbx", ".tfvars"];
export const STARTS = [".env", ".dev.vars", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"];
export const NAMES = [".npmrc", ".netrc", "_netrc", ".pypirc", ".pgpass", ".git-credentials"];
export const STEMS = ["credentials", "secrets"];
export const CODE = ["ts", "tsx", "js", "jsx", "rs", "py", "go", "md"];

export function isSecret(path: string): boolean {
  const name = (path.replaceAll("\\", "/").split("/").pop() ?? "").toLowerCase();
  const stem = name.replace(/^\.+/, "").split(".")[0]!;
  return (
    ENDS.some((e) => name.endsWith(e)) ||
    STARTS.some((s) => name.startsWith(s)) ||
    NAMES.includes(name) ||
    (STEMS.includes(stem) && !CODE.some((e) => name.endsWith(`.${e}`)))
  );
}
