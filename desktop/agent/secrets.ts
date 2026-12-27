// Files that by their name hold keys. The same list as `is_secret` in `src-tauri/src/review.rs`; a test compares them.
export const ENDS = [".env", ".pem", ".p8", ".key", ".p12", ".pfx", ".jks", ".keystore", ".ppk", ".kdbx", ".tfvars", ".tfvars.json", ".asc"];
export const STARTS = [".env", ".dev.vars", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa", "kubeconfig", "terraform.tfstate"];
export const PLACES = [".ssh/", ".aws/", ".gnupg/", ".docker/", ".kube/"];
export const NAMES = [".npmrc", ".netrc", "_netrc", ".pypirc", ".pgpass", ".git-credentials", ".htpasswd", ".s3cfg", ".boto"];
export const STEMS = ["credentials", "secrets"];
export const CODE = ["ts", "tsx", "js", "jsx", "rs", "py", "go", "md"];

export function isSecret(path: string): boolean {
  const all = path.replaceAll("\\", "/").toLowerCase();
  const name = all.split("/").pop() ?? "";
  const stem = name.replace(/^\.+/, "").split(".")[0]!;
  return (
    ENDS.some((e) => name.endsWith(e)) ||
    PLACES.some((p) => all.startsWith(p) || all.includes(`/${p}`)) ||
    STARTS.some((s) => name.startsWith(s)) ||
    NAMES.includes(name) ||
    (STEMS.includes(stem) && !CODE.some((e) => name.endsWith(`.${e}`)))
  );
}
