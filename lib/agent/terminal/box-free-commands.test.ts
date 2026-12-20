import { describe, expect, it } from "vitest";
import { needsNoBox } from "./box-free-commands";

describe("needsNoBox — what Len mini runs without opening the E2B box", () => {
  it.each([
    "grep -n \"precio\" /index.html",
    "cd / && grep -rn 'Vine tres noches' .",
    "wc -l /index.html /contacto/index.html",
    "ls /.openlen/catalogo/",
    "cat /src/App.tsx | head -40",
    "grep -c section /index.html 2>/dev/null",
    "find / -name '*.html' | sort | uniq",
    "sed -n '10,40p' /index.html",
    "diff /a.html /b.html > /dev/null && echo same",
    "echo $(grep -c x /index.html)",
    "tail -n 5 /index.html; pwd",
    "cut -d, -f1 /data.csv | tr a-z A-Z",
  ])("needs no box: %s", (command) => {
    expect(needsNoBox(command)).toBe(true);
  });

  it.each([
    ["a real process", "python3 - <<'EOF'\nprint(1)\nEOF"],
    ["node", "node -e 'console.log(1)'"],
    ["npm", "npm install"],
    ["writing a file", "grep x /index.html > /out.txt"],
    ["appending to a file", "echo hi >> /notes.md"],
    ["sed in place", "sed -i 's/a/b/' /index.html"],
    ["sed in place, joined flag", "sed -ni 's/a/b/p' /index.html"],
    ["sed without -n", "sed 's/a/b/' /index.html"],
    ["find -exec", "find / -name '*.tmp' -exec rm {} \\;"],
    ["find -delete", "find / -name '*.tmp' -delete"],
    ["an assignment", "X=1 ls"],
    ["export", "export X=1"],
    ["a substitution that runs a process", "echo $(node -v)"],
    ["a loop", "for f in *.html; do wc -l $f; done"],
    ["a background job", "grep x /index.html &"],
    ["a command name from a variable", "$CMD /index.html"],
    ["awk", "awk '{print $1}' /data.csv"],
    ["curl", "curl https://example.com"],
    ["unparseable", "grep 'unterminated"],
    ["empty", "   "],
  ])("opens the box for %s", (_why, command) => {
    expect(needsNoBox(command)).toBe(false);
  });
});
