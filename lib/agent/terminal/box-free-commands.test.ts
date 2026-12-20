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
    // Writing files (21/12, «más barato»): the interpreted terminal saves each change through Write's guards when
    // the command ends, so a box opened later starts from what is already saved.
    "grep x /index.html > /out.txt",
    "echo hi >> /notes.md",
    "sed -i 's/a/b/' /index.html",
    "sed -ni 's/a/b/p' /index.html",
    "mkdir -p /css /js && touch /js/app.js",
    "cat > /css/style.css <<'EOF'\nbody { margin: 0 }\nEOF",
    "cat >> /notes.md <<EOF\nlínea nueva\nEOF",
    "cp /index.html /old.html && mv /old.html /backup.html && rm /backup.html",
    "echo hola | tee /a.txt",
    "supabase status 2>&1 | head -20",
  ])("needs no box: %s", (command) => {
    expect(needsNoBox(command)).toBe(true);
  });

  it.each([
    ["a real process", "python3 - <<'EOF'\nprint(1)\nEOF"],
    ["node", "node -e 'console.log(1)'"],
    ["npm", "npm install"],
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
    ["a heredoc that runs a process", "cat > /a.txt <<EOF\n$(node -v)\nEOF"],
    ["a computed file name", "echo hi > $(node -e 1)"],
    // $HOME is / in the interpreted terminal and not in the box: a file written from it would differ.
    ["a heredoc with a variable", "cat > /a.txt <<EOF\n$HOME\nEOF"],
    ["a file named by a variable", "echo hi > $OUT"],
    ["unparseable", "grep 'unterminated"],
    ["empty", "   "],
  ])("opens the box for %s", (_why, command) => {
    expect(needsNoBox(command)).toBe(false);
  });
});
