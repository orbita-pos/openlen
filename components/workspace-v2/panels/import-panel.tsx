"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import JSZip from "jszip";
import { useLocale, useTranslations } from "next-intl";
import {
  AlertTriangle,
  Archive,
  FolderUp,
  GitBranch,
  Loader2,
  Lock,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  classifyImportPath,
  detectSingleRootPrefix,
  extractEnvVarNames,
  guessStackHint,
  MAX_IMPORT_FILES,
  MAX_IMPORT_ZIP_BYTES,
  normalizeImportPath,
} from "@/lib/projects/import-filter";

// ─────────────────────────────────────────────────────────────────────────────
// Import-project entry panel (Bloque 4, ?mode=import):
// Two tabs:
//   - GitHub: paste a public repo URL (or pick a connected private/public repo
//     from the user's GitHub App), optional branch and monorepo subfolder.
//   - ZIP / Folder: drag-and-drop a .zip or pick a local folder (filtered &
//     packed into a clean ZIP in the browser via JSZip before uploading), with
//     an instant pre-upload review showing detected stack, file counts, skipped
//     caches, and excluded secret files / env var names.
// ─────────────────────────────────────────────────────────────────────────────

export const IMPORT_HANDOFF_KEY = "openlen:import-handoff";

type Tab = "github" | "zip";

interface RepoOption {
  readonly fullName: string;
  readonly owner: string;
  readonly name: string;
  readonly defaultBranch: string;
  readonly private: boolean;
  readonly description: string | null;
}

interface LocalReview {
  readonly file: File;
  readonly label: string;
  readonly fileCount: number;
  readonly skippedCount: number;
  readonly totalBytes: number;
  readonly stackHint: string;
  readonly secretFiles: readonly string[];
  readonly envVarNames: readonly string[];
}

interface ImportApiResult {
  readonly projectId: string;
  readonly title: string;
  readonly lane: string;
  readonly stack: string;
  readonly fileCount: number;
  readonly skippedCount: number;
  readonly envVarNames: readonly string[];
  readonly secretFilesExcluded: readonly string[];
  readonly redactedSecrets: ReadonlyArray<{ readonly path: string; readonly kind: string }>;
  readonly unlinkedDocuments?: readonly string[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildHandoffPrompt(res: ImportApiResult, source: "github" | "zip", originUrl?: string): string {
  const notes: string[] = [];
  if (res.envVarNames.length > 0) {
    notes.push(`excluded .env variables (names only): ${res.envVarNames.join(", ")}`);
  }
  if (res.redactedSecrets.length > 0) {
    notes.push(`redacted ${res.redactedSecrets.length} literal secret(s) in code`);
  }
  // Said first and by name: they become public when the project is published.
  const papers = res.unlinkedDocuments ?? [];
  if (papers.length > 0) {
    const more = papers.length > 10 ? ` and ${papers.length - 10} more` : "";
    notes.unshift(`no page links to ${papers.slice(0, 10).join(", ")}${more}, but publishing would let anyone with the address open them; before I publish, ask me whether to delete them from the project`);
  }
  const sourceNote = source === "github" && originUrl ? ` from ${originUrl}` : "";
  const extra = notes.length > 0 ? ` Note: ${notes.join("; ")}.` : "";
  return `I just imported this ${res.stack} project${sourceNote} (${res.fileCount} files).${extra} Please inspect the repository, tell me its current status, how to run or build it, and what (if anything) is broken or missing — without modifying files yet until I confirm.`;
}

export function ImportPanel() {
  const t = useTranslations("panelsA");
  const locale = useLocale();

  const [tab, setTab] = useState<Tab>("github");
  const [title, setTitle] = useState("");
  const [rootDir, setRootDir] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // GitHub tab state
  const [repoUrl, setRepoUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [reposLoading, setReposLoading] = useState(false);
  const [ghConfigured, setGhConfigured] = useState(false);
  const [ghConnected, setGhConnected] = useState(false);
  const [repos, setRepos] = useState<readonly RepoOption[]>([]);

  // ZIP / Folder tab state
  const [scanning, setScanning] = useState(false);
  const [review, setReview] = useState<LocalReview | null>(null);
  const [dragging, setDragging] = useState(false);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setReposLoading(true);
    fetch("/api/projects/from-github/repos")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { configured?: boolean; connected?: boolean; repos?: RepoOption[] } | null) => {
        if (!active || !data) return;
        setGhConfigured(Boolean(data.configured));
        setGhConnected(Boolean(data.connected));
        setRepos(Array.isArray(data.repos) ? data.repos : []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setReposLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const redirectToImported = useCallback(
    (res: ImportApiResult, source: "github" | "zip", originUrl?: string) => {
      try {
        window.sessionStorage.setItem(
          IMPORT_HANDOFF_KEY,
          JSON.stringify({
            projectId: res.projectId,
            draft: buildHandoffPrompt(res, source, originUrl),
          }),
        );
      } catch {
        /* ignore storage failures */
      }
      window.location.href = `/${locale}/new?project=${encodeURIComponent(res.projectId)}&imported=1`;
    },
    [locale],
  );

  const inspectZipFile = useCallback(
    async (file: File) => {
      setError(null);
      setReview(null);
      if (file.size === 0) {
        setError(t("import.errorEmpty"));
        return;
      }
      if (file.size > MAX_IMPORT_ZIP_BYTES) {
        setError(t("import.errorTooLarge", { maxMb: Math.round(MAX_IMPORT_ZIP_BYTES / (1024 * 1024)) }));
        return;
      }
      setScanning(true);
      try {
        const zip = await JSZip.loadAsync(file);
        const rawEntries: Array<{ obj: JSZip.JSZipObject; norm: string }> = [];
        let skipped = 0;
        for (const [rawName, obj] of Object.entries(zip.files)) {
          if (obj.dir) continue;
          const norm = normalizeImportPath(rawName);
          if (!norm || norm.startsWith("__MACOSX/")) {
            skipped++;
            continue;
          }
          rawEntries.push({ obj, norm });
        }
        const singleRoot = detectSingleRootPrefix(rawEntries.map((r) => r.norm));
        const keptPaths: string[] = [];
        const secretFiles: string[] = [];
        const envVars = new Set<string>();
        let pkgText: string | null = null;

        for (const item of rawEntries) {
          const rel = singleRoot && item.norm.startsWith(singleRoot)
            ? item.norm.slice(singleRoot.length)
            : item.norm;
          const verdict = classifyImportPath(rel);
          if (verdict === "skip-cache" || verdict === "skip-invalid") {
            skipped++;
            continue;
          }
          if (verdict === "skip-secret-file") {
            skipped++;
            secretFiles.push(`/${rel}`);
            const base = rel.slice(rel.lastIndexOf("/") + 1).toLowerCase();
            if (base.startsWith(".env")) {
              try {
                const txt = await item.obj.async("string");
                if (txt.length <= 256 * 1024) {
                  for (const k of extractEnvVarNames(txt)) envVars.add(k);
                }
              } catch {
                /* best effort */
              }
            }
            continue;
          }
          keptPaths.push(rel);
          if (rel === "package.json") {
            try {
              pkgText = await item.obj.async("string");
            } catch {
              /* ignore */
            }
          }
        }

        if (keptPaths.length === 0) {
          setError(t("import.errorEmpty"));
          return;
        }
        if (keptPaths.length > MAX_IMPORT_FILES) {
          setError(t("import.errorTooManyFiles", { max: MAX_IMPORT_FILES }));
          return;
        }

        if (!title.trim()) {
          setTitle(file.name.replace(/\.zip$/i, ""));
        }
        setReview({
          file,
          label: file.name,
          fileCount: keptPaths.length,
          skippedCount: skipped,
          totalBytes: file.size,
          stackHint: guessStackHint(keptPaths, pkgText),
          secretFiles: secretFiles.sort(),
          envVarNames: [...envVars].sort(),
        });
      } catch {
        setError(t("import.errorInvalidZip"));
      } finally {
        setScanning(false);
      }
    },
    [t, title],
  );

  const inspectFolderFiles = useCallback(
    async (fileList: FileList) => {
      setError(null);
      setReview(null);
      const raw = Array.from(fileList);
      if (raw.length === 0) return;

      setScanning(true);
      try {
        const normalized: Array<{ file: File; norm: string }> = [];
        let skipped = 0;
        for (const f of raw) {
          const rawPath = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
          const norm = normalizeImportPath(rawPath);
          if (!norm) {
            skipped++;
            continue;
          }
          normalized.push({ file: f, norm });
        }
        const singleRoot = detectSingleRootPrefix(normalized.map((n) => n.norm));
        const folderLabel = singleRoot ? singleRoot.slice(0, -1) : "imported-folder";

        const zip = new JSZip();
        const keptPaths: string[] = [];
        const secretFiles: string[] = [];
        const envVars = new Set<string>();
        let pkgText: string | null = null;
        let totalRawBytes = 0;

        for (const item of normalized) {
          const rel = singleRoot && item.norm.startsWith(singleRoot)
            ? item.norm.slice(singleRoot.length)
            : item.norm;
          const verdict = classifyImportPath(rel);
          if (verdict === "skip-cache" || verdict === "skip-invalid") {
            skipped++;
            continue;
          }
          if (verdict === "skip-secret-file") {
            skipped++;
            secretFiles.push(`/${rel}`);
            const base = rel.slice(rel.lastIndexOf("/") + 1).toLowerCase();
            if (base.startsWith(".env") && item.file.size <= 256 * 1024) {
              try {
                const txt = await item.file.text();
                for (const k of extractEnvVarNames(txt)) envVars.add(k);
              } catch {
                /* ignore */
              }
            }
            continue;
          }
          if (keptPaths.length >= MAX_IMPORT_FILES) {
            setError(t("import.errorTooManyFiles", { max: MAX_IMPORT_FILES }));
            return;
          }
          keptPaths.push(rel);
          totalRawBytes += item.file.size;
          if (rel === "package.json" && item.file.size <= 512 * 1024) {
            try {
              pkgText = await item.file.text();
            } catch {
              /* ignore */
            }
          }
          zip.file(rel, item.file);
        }

        if (keptPaths.length === 0) {
          setError(t("import.errorEmpty"));
          return;
        }

        const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
        if (blob.size > MAX_IMPORT_ZIP_BYTES) {
          setError(t("import.errorTooLarge", { maxMb: Math.round(MAX_IMPORT_ZIP_BYTES / (1024 * 1024)) }));
          return;
        }
        const packed = new File([blob], `${folderLabel}.zip`, { type: "application/zip" });
        if (!title.trim()) setTitle(folderLabel);
        setReview({
          file: packed,
          label: folderLabel,
          fileCount: keptPaths.length,
          skippedCount: skipped,
          totalBytes: totalRawBytes,
          stackHint: guessStackHint(keptPaths, pkgText),
          secretFiles: secretFiles.sort(),
          envVarNames: [...envVars].sort(),
        });
      } catch {
        setError(t("import.errorInvalidZip"));
      } finally {
        setScanning(false);
      }
    },
    [t, title],
  );

  const handleImportGitHub = async () => {
    if (submitting || !repoUrl.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/projects/from-github", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: repoUrl.trim(),
          branch: branch.trim() || undefined,
          rootDir: rootDir.trim() || undefined,
          title: title.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<ImportApiResult> & {
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.projectId) {
        setError(data.message ?? data.error ?? t("import.errorHttp", { status: res.status }));
        setSubmitting(false);
        return;
      }
      redirectToImported(data as ImportApiResult, "github", repoUrl.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  const handleImportZip = async () => {
    if (submitting || !review) return;
    setSubmitting(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", review.file);
      if (title.trim()) form.append("title", title.trim());
      if (rootDir.trim()) form.append("rootDir", rootDir.trim());

      const res = await fetch("/api/projects/from-zip", {
        method: "POST",
        body: form,
      });
      const data = (await res.json().catch(() => ({}))) as Partial<ImportApiResult> & {
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.projectId) {
        setError(data.message ?? data.error ?? t("import.errorHttp", { status: res.status }));
        setSubmitting(false);
        return;
      }
      redirectToImported(data as ImportApiResult, "zip");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void inspectZipFile(f);
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-4 pt-4 pb-3 border-b bd shrink-0">
        <div className="flex items-center gap-2 mb-1.5">
          <FolderUp size={14} className="text-accent" />
          <h2 className="text-[11px] uppercase tracking-[0.16em] fg-faint font-semibold ui-small">
            {t("import.heading")}
          </h2>
        </div>
        <p className="text-[12px] fg-muted leading-snug">{t("import.description")}</p>

        <div className="mt-3 grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[color:var(--bg)] ring-1 ring-[color:var(--border)]">
          <button
            type="button"
            onClick={() => {
              setTab("github");
              setError(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-md text-[12px] font-medium transition ${
              tab === "github"
                ? "bg-elev fg shadow-sm ring-1 ring-[color:var(--border)]"
                : "fg-muted hover:fg"
            }`}
          >
            <GitBranch size={13} />
            {t("import.tabGithub")}
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("zip");
              setError(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-md text-[12px] font-medium transition ${
              tab === "zip"
                ? "bg-elev fg shadow-sm ring-1 ring-[color:var(--border)]"
                : "fg-muted hover:fg"
            }`}
          >
            <Archive size={13} />
            {t("import.tabZip")}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3 nice-scroll">
        {tab === "github" ? (
          <>
            {reposLoading ? (
              <div className="flex items-center gap-2 text-[11.5px] fg-faint py-1">
                <Loader2 size={13} className="animate-spin" />
                {t("import.loadingRepos")}
              </div>
            ) : ghConnected && repos.length > 0 ? (
              <div>
                <label className="block text-[10px] uppercase tracking-[0.14em] fg-faint font-semibold mb-1.5">
                  {t("import.yourReposLabel")}
                </label>
                <div className="max-h-36 overflow-y-auto rounded-lg ring-1 ring-[color:var(--border)] divide-y divide-[color:var(--border)] bg-[color:var(--bg)] nice-scroll">
                  {repos.map((r) => {
                    const url = `https://github.com/${r.fullName}`;
                    const selected = repoUrl.trim().toLowerCase() === url.toLowerCase();
                    return (
                      <button
                        key={r.fullName}
                        type="button"
                        onClick={() => {
                          setRepoUrl(url);
                          setBranch(r.defaultBranch);
                          if (!title.trim()) setTitle(r.name);
                          setError(null);
                        }}
                        className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-[12px] transition ${
                          selected ? "bg-[var(--accent)]/10 fg" : "hover:bg-hover fg-muted"
                        }`}
                      >
                        <span className="truncate font-mono text-[11.5px]">{r.fullName}</span>
                        <span className="inline-flex items-center gap-1 text-[10px] fg-faint shrink-0">
                          {r.private && <Lock size={10} />}
                          {r.defaultBranch}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : ghConfigured && !ghConnected ? (
              <p className="text-[11.5px] fg-faint leading-snug">
                {t("import.githubPublicHint")}
              </p>
            ) : null}

            <div>
              <label className="block text-[10px] uppercase tracking-[0.14em] fg-faint font-semibold mb-1.5">
                {t("import.repoUrlLabel")}
              </label>
              <input
                type="text"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                disabled={submitting}
                className="w-full h-9 px-2.5 text-[12.5px] font-mono rounded-md ring-1 ring-[color:var(--border)] bg-[color:var(--bg)] fg placeholder:fg-faint focus:outline-none focus:ring-[color:var(--border-strong)] disabled:opacity-50"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] uppercase tracking-[0.14em] fg-faint font-semibold mb-1.5">
                  {t("import.branchLabel")}
                </label>
                <input
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                  disabled={submitting}
                  className="w-full h-8 px-2.5 text-[12px] font-mono rounded-md ring-1 ring-[color:var(--border)] bg-[color:var(--bg)] fg placeholder:fg-faint focus:outline-none focus:ring-[color:var(--border-strong)] disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase tracking-[0.14em] fg-faint font-semibold mb-1.5">
                  {t("import.rootDirLabel")}
                </label>
                <input
                  type="text"
                  value={rootDir}
                  onChange={(e) => setRootDir(e.target.value)}
                  placeholder={t("import.rootDirPlaceholder")}
                  disabled={submitting}
                  className="w-full h-8 px-2.5 text-[12px] font-mono rounded-md ring-1 ring-[color:var(--border)] bg-[color:var(--bg)] fg placeholder:fg-faint focus:outline-none focus:ring-[color:var(--border-strong)] disabled:opacity-50"
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <input
              ref={zipInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void inspectZipFile(f);
                e.target.value = "";
              }}
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              // eslint-disable-next-line react/no-unknown-property
              {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void inspectFolderFiles(e.target.files);
                }
                e.target.value = "";
              }}
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`rounded-xl border-2 border-dashed p-5 text-center transition ${
                dragging
                  ? "border-[var(--accent)] bg-[var(--accent)]/5"
                  : "border-[color:var(--border)] bg-[color:var(--bg)]"
              }`}
            >
              {scanning ? (
                <div className="flex flex-col items-center gap-2 py-2">
                  <Loader2 size={18} className="animate-spin text-accent" />
                  <span className="text-[12px] fg-muted">{t("import.scanning")}</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <Upload size={18} className="mx-auto fg-faint" />
                  <p className="text-[12px] fg-muted">{t("import.dropHint")}</p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => zipInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md ring-1 ring-[color:var(--border)] bg-elev text-[12px] font-medium fg hover:bg-hover transition"
                    >
                      <Archive size={12} />
                      {t("import.pickZip")}
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => folderInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md ring-1 ring-[color:var(--border)] bg-elev text-[12px] font-medium fg hover:bg-hover transition"
                    >
                      <FolderUp size={12} />
                      {t("import.pickFolder")}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {review && (
              <div className="rounded-lg ring-1 ring-[color:var(--border)] bg-[color:var(--bg)] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold fg truncate">{review.label}</span>
                  <span className="rounded bg-elev px-1.5 py-0.5 text-[10.5px] font-mono uppercase fg-muted ring-1 ring-[color:var(--border)]">
                    {review.stackHint}
                  </span>
                </div>
                <div className="text-[11.5px] fg-muted">
                  {t("import.reviewSummary", {
                    files: review.fileCount,
                    size: formatBytes(review.totalBytes),
                    skipped: review.skippedCount,
                  })}
                </div>
                {(review.secretFiles.length > 0 || review.envVarNames.length > 0) && (
                  <div className="flex items-start gap-2 rounded-md ring-1 ring-amber-200 dark:ring-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                    <ShieldAlert size={13} className="mt-0.5 shrink-0" />
                    <div className="space-y-0.5">
                      <div>
                        {t("import.secretsExcluded", { count: review.secretFiles.length })}
                      </div>
                      {review.envVarNames.length > 0 && (
                        <div className="font-mono text-[10.5px] opacity-90 break-all">
                          {review.envVarNames.join(", ")}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        <div>
          <label className="block text-[10px] uppercase tracking-[0.14em] fg-faint font-semibold mb-1.5">
            {t("import.projectNameLabel")}
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("import.projectNamePlaceholder")}
            disabled={submitting}
            className="w-full h-8 px-2.5 text-[12.5px] rounded-md ring-1 ring-[color:var(--border)] bg-[color:var(--bg)] fg placeholder:fg-faint focus:outline-none focus:ring-[color:var(--border-strong)] disabled:opacity-50"
          />
        </div>

        <div className="flex items-start gap-2 text-[11px] fg-faint leading-snug">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span>{t("import.securityNote")}</span>
        </div>
      </div>

      {error && (
        <div className="mx-4 mb-2 shrink-0 flex items-start gap-2 px-2.5 py-2 rounded-md ring-1 ring-red-300 dark:ring-red-500/30 bg-red-50 dark:bg-red-500/5">
          <X size={12} className="text-red-600 dark:text-red-400 shrink-0 mt-px" />
          <span className="text-[11px] text-red-700 dark:text-red-300 leading-snug">
            {error}
          </span>
        </div>
      )}

      <div className="px-4 pb-4 pt-2 shrink-0 border-t bd">
        <button
          type="button"
          onClick={tab === "github" ? handleImportGitHub : handleImportZip}
          disabled={
            submitting ||
            scanning ||
            (tab === "github" ? repoUrl.trim().length === 0 : !review)
          }
          className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-md bg-[var(--accent-strong)] text-white text-[12.5px] font-medium hover:brightness-105 active:brightness-95 shadow-coral transition disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting ? (
            <>
              <Loader2 size={13} className="animate-spin" />
              {t("import.importing")}
            </>
          ) : (
            <>
              <Sparkles size={13} />
              {t("import.submit")}
            </>
          )}
        </button>
      </div>
    </div>
  );
}
