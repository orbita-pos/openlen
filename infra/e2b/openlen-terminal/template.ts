// The real terminal's E2B template (spec local 2026-10-21-real-terminal-e2b, §4): Ubuntu with Node
// 22 (production's, infra/app/setup-node.sh), Python 3 with pip, git, ripgrep, jq, sqlite3, curl and
// unzip, plus OpenLen's scripts in /opt/openlen/bin (lib/agent/sandbox/template-files.ts). Built by
// `npm run sandbox:template`, which writes the scripts to `filesDir` first: E2B's `copy` takes local
// files. API from docs.e2b.dev/template (read 2026-10-21); the SDK is the `e2b` package.

import { OFFICE_PYTHON_PACKAGES, PDF_PYTHON_PACKAGES, PLAYWRIGHT_BROWSERS, PLAYWRIGHT_DIR, PLAYWRIGHT_VERSION } from "../../../lib/agent/sandbox/template-files";

/** The parts of E2B's Template builder this file uses. */
export interface TemplateBuilderLike {
  fromImage(image: string): TemplateBuilderLike;
  aptInstall(packages: string[]): TemplateBuilderLike;
  runCmd(command: string, o?: { user?: string }): TemplateBuilderLike;
  copy(from: string, to: string): TemplateBuilderLike;
}

// libnss3-tools: `certutil`, to put E2B's proxy authority in Chromium's own store when each box opens
// (it differs per box; measured 21/10, docs/superpowers/specs/2026-10-21-playwright-in-the-box-notes.md).
// The office skills (spec local 2026-10-26-len-skills, §4.7): LibreOffice to recalculate, render and
// export (its Python bridge, python3-uno, for recalc.py), poppler for page images, and a font family.
// The pdf skill (spec local 2026-10-27-len-pdf-skill, §4.4 and §4.7): qpdf, tesseract in Len's ten
// languages (English comes with it), and TrueType fonts for Japanese, Korean and Chinese.
export const UBUNTU_IMAGE = "public.ecr.aws/ubuntu/ubuntu:24.04";

export const APT_PACKAGES = [
  "ca-certificates", "curl", "git", "ripgrep", "jq", "sqlite3", "unzip", "python3", "python3-pip", "python3-venv", "libnss3-tools",
  "build-essential", "pkg-config", "libssl-dev",
  "libreoffice-calc", "libreoffice-writer", "libreoffice-impress", "python3-uno", "poppler-utils", "fonts-dejavu",
  "qpdf", "tesseract-ocr", "tesseract-ocr-spa", "tesseract-ocr-por", "tesseract-ocr-fra", "tesseract-ocr-deu", "tesseract-ocr-ita",
  "tesseract-ocr-jpn", "tesseract-ocr-kor", "tesseract-ocr-chi-sim", "tesseract-ocr-nld",
  "fonts-ipafont-gothic", "fonts-nanum", "fonts-wqy-zenhei",
];

export function defineTemplate(Template: () => TemplateBuilderLike, filesDir: string): TemplateBuilderLike {
  return Template()
    // Ubuntu 24.04 from Canonical's own mirror on AWS (the same image as Docker Hub's ubuntu:24.04, which E2B's
    // builder was denied on 2026-10-29: «access denied … you don't have permission to pull this image»).
    .fromImage(UBUNTU_IMAGE)
    .aptInstall(APT_PACKAGES)
    .runCmd("curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs", { user: "root" })
    .copy(filesDir, "/opt/openlen/bin")
    .runCmd("chmod 755 /opt/openlen/bin/* && mkdir -p /run/openlen/requests /run/openlen/responses && chown -R user /run/openlen", {
      user: "root",
    })
    // Measured in a real box (21/10): commands run as `user`, and / was root's 755, so nothing could be
    // created or removed at the project's root. Not 1777: with the sticky bit, E2B's file service
    // (root) can't reopen the user's files there (protected_regular). The user has sudo anyway.
    .runCmd("chown user:user /", { user: "root" })
    // Ubuntu 24.04 refuses pip outside a venv (PEP 668); with this, `pip install` goes to ~/.local.
    .runCmd("printf '[global]\\nbreak-system-packages = true\\n' > /etc/pip.conf", { user: "root" })
    // The office skills' and the pdf skill's Python packages, for every user of the box (spec local
    // 2026-10-26-len-skills and 2026-10-27-len-pdf-skill).
    .runCmd(`pip install --no-cache-dir ${Object.entries({ ...OFFICE_PYTHON_PACKAGES, ...PDF_PYTHON_PACKAGES }).map(([n, v]) => `${n}==${v}`).join(" ")}`, { user: "root" })
    // `npm install -g` in the user's home (the box's PATH has its bin, lib/agent/sandbox/sandbox-terminal.ts).
    .runCmd("mkdir -p /home/user/.npm-global && printf 'prefix=/home/user/.npm-global\\n' > /home/user/.npmrc && chown -R user:user /home/user/.npm-global /home/user/.npmrc", {
      user: "root",
    })
    // Playwright at a fixed version with its Chromium and system libraries (the pages' /tests). The box
    // finds it through PLAYWRIGHT_BROWSERS_PATH, NODE_PATH and, for ESM, the resolver NODE_OPTIONS
    // loads (lib/agent/sandbox/sandbox-terminal.ts, template-files.ts).
    .runCmd(
      `mkdir -p ${PLAYWRIGHT_DIR} && cd ${PLAYWRIGHT_DIR} && npm init -y >/dev/null && npm i @playwright/test@${PLAYWRIGHT_VERSION} --no-audit --no-fund && PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_BROWSERS} npx playwright install --with-deps chromium && chmod -R a+rX ${PLAYWRIGHT_DIR} ${PLAYWRIGHT_BROWSERS}`,
      { user: "root" },
    )
    // Multi-language toolchains (Bloque 2, spec 2026-12-11): pytest, pnpm, Rust (+ wasm32-unknown-unknown + wasm-pack), and Go.
    // Installed under /opt/rust and /usr/local/go (both in SYSTEM_TOP_LEVEL, never synced to Postgres/R2).
    .runCmd("pip install --no-cache-dir pytest==8.3.4", { user: "root" })
    .runCmd("npm install -g pnpm --no-audit --no-fund", { user: "root" })
    .runCmd(
      "export RUSTUP_HOME=/opt/rust/rustup CARGO_HOME=/opt/rust/cargo PATH=\"/opt/rust/cargo/bin:$PATH\" && mkdir -p /opt/rust /home/user/.cargo /home/user/go && curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable --no-modify-path && /opt/rust/cargo/bin/rustup target add wasm32-unknown-unknown && curl -fsSL https://rustwasm.github.io/wasm-pack/installer/init.sh | sh && /opt/rust/cargo/bin/rustc --version && /opt/rust/cargo/bin/wasm-pack --version && chmod -R a+rX /opt/rust && chown -R user:user /home/user/.cargo /home/user/go",
      { user: "root" },
    )
    .runCmd(
      "curl -fsSL https://go.dev/dl/go1.23.6.linux-amd64.tar.gz | tar -C /usr/local -xzf - && /usr/local/go/bin/go version && chmod -R a+rX /usr/local/go",
      { user: "root" },
    );
}
