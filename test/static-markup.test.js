/**
 * Regression test for the "raw HTML rendering" finding (ui.js).
 *
 * The panel markup is a static constant parsed inside an inert <template>.
 * This test fails if a future change makes the markup dynamic, which is what
 * would turn the innerHTML sink into an XSS vector.
 *
 * Run: node test/static-markup.test.js
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const ui = fs.readFileSync(path.join(root, "ui.js"), "utf8");

const failures = [];
const ok = (name) => console.log(`ok   ${name}`);
const fail = (name, detail) => {
  failures.push(name);
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
};

/* 1. Exactly one HTML-parsing sink, and it targets a <template>. */
const sinks = [...ui.matchAll(/(\w+)\.innerHTML\s*=/g)].map((match) => match[1]);
if (sinks.length === 1 && sinks[0] === "panelTemplate") {
  ok("single innerHTML sink writes to an inert <template>");
} else {
  fail("single innerHTML sink writes to an inert <template>", `sinks: ${sinks.join(", ") || "none"}`);
}

if (!/\b(insertAdjacentHTML|outerHTML\s*=|document\.write)\b/.test(ui)) {
  ok("no other raw HTML sinks (insertAdjacentHTML, outerHTML, document.write)");
} else {
  fail("no other raw HTML sinks", "found insertAdjacentHTML / outerHTML / document.write");
}

/* 2. The markup constant exists and contains no dynamic values. */
const start = ui.indexOf("const PANEL_HTML = `");
const end = start === -1 ? -1 : ui.indexOf("\n  `;", start);

if (start !== -1 && end !== -1) {
  const markup = ui.slice(start, end);

  if (!markup.includes("${")) {
    ok("PANEL_HTML has no template interpolation");
  } else {
    fail("PANEL_HTML has no template interpolation", "untrusted value could become HTML");
  }

  if (!/\son[a-z]+\s*=/i.test(markup)) {
    ok("PANEL_HTML has no inline event handlers");
  } else {
    fail("PANEL_HTML has no inline event handlers");
  }

  if (!/(javascript|vbscript)\s*:/i.test(markup)) {
    ok("PANEL_HTML has no javascript:/vbscript: URLs");
  } else {
    fail("PANEL_HTML has no javascript:/vbscript: URLs");
  }
} else {
  fail("PANEL_HTML constant found", "markup constant not found in ui.js");
}

/* 3. Dynamic content must be written as text, never as HTML. */
const textWrites = [
  [/box\.textContent\s*=/, "answer rendered with textContent"],
  [/bubble\.textContent\s*=/, "chat bubble rendered with textContent"],
  [/\$\(\"\.status-text\"\)\.textContent/, "status rendered with textContent"],
];

for (const [pattern, name] of textWrites) {
  if (pattern.test(ui)) ok(name);
  else fail(name);
}

if (!/eval\s*\(|new\s+Function\s*\(/.test(ui)) {
  ok("no eval / new Function");
} else {
  fail("no eval / new Function");
}

if (failures.length) {
  console.error(`\n${failures.length} static-markup check(s) failed`);
  process.exit(1);
}

console.log("\nstatic-markup checks passed");
