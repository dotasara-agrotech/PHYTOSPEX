#!/usr/bin/env python3
"""Markdown -> styled HTML -> PDF (Chrome headless). Built for the master program doc."""
import re, subprocess, sys, pathlib, html as htmllib
import markdown

SRC = pathlib.Path(sys.argv[1])
OUT = pathlib.Path(sys.argv[2])
tmp_html = pathlib.Path("/tmp/_master_program.html")

text = SRC.read_text(encoding="utf-8")

md = markdown.Markdown(extensions=["tables", "fenced_code", "attr_list", "md_in_html"])
body = md.convert(text)

# Wrap status glyphs + priority stars in styled spans so they read well in print.
body = body.replace("✅", '<span class="st done">DONE</span>')
body = body.replace("🟡", '<span class="st part">WIP</span>')
body = body.replace("⬜", '<span class="st todo">TODO</span>')
body = body.replace("★★", '<span class="pri pri2">CRITICAL</span>')
body = body.replace("★", '<span class="pri">KEY</span>')

CSS = """
@page { size: A4; margin: 14mm 12mm 16mm 12mm; }
* { box-sizing: border-box; }
body {
  font-family: -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif;
  font-size: 8.6pt; line-height: 1.45; color: #23201b; margin: 0;
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
h1 { font-size: 21pt; line-height:1.2; margin: 0 0 6px; color:#3f4a33; font-weight:700; letter-spacing:-0.2px; }
h1 + h3 { font-size: 11pt; font-weight: 400; color:#6d6455; margin: 0 0 14px; line-height:1.4; }
h2 {
  font-size: 13pt; margin: 20px 0 8px; color: #3f4a33; font-weight: 700;
  border-bottom: 2px solid #7C8B6A; padding-bottom: 4px; page-break-after: avoid;
}
h3 { font-size: 10pt; margin: 14px 0 6px; color:#5c5445; page-break-after: avoid; }
p { margin: 6px 0; }
em { color:#6d6455; }
strong { color:#2b2822; }
hr { border:none; border-top:1px solid #ddd6c8; margin:16px 0; }
a { color:#5E7C8B; text-decoration:none; }
ul, ol { margin:6px 0 6px 18px; padding:0; }
li { margin:2px 0; }
code { background:#f3ece0; padding:1px 4px; border-radius:3px; font-family:"SF Mono",Menlo,monospace; font-size:7.8pt; color:#7a4b2a; }
pre { background:#f7f3ea; border:1px solid #e3dbcb; border-radius:6px; padding:10px 12px; overflow:hidden;
      font-family:"SF Mono",Menlo,monospace; font-size:7.6pt; line-height:1.5; page-break-inside:avoid; }
pre code { background:none; padding:0; color:#3d3833; }
blockquote { margin:10px 0; padding:8px 12px; background:#f6f2e8; border-left:3px solid #C08457; color:#4a4438; }
blockquote p { margin:3px 0; }

table { width:100%; border-collapse:collapse; margin:8px 0 14px; font-size:7.9pt; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
th { background:#4a5540; color:#fff; text-align:left; padding:5px 6px; font-weight:600; font-size:7.7pt; border:1px solid #3c4534; }
td { padding:4px 6px; border:1px solid #ddd6c8; vertical-align:top; }
tbody tr:nth-child(even) td { background:#faf7f1; }

/* Phase tables: ID | Phase | Delivers | Dep | E | St  */
table td:first-child { white-space:nowrap; font-weight:700; color:#3f4a33; width:6%; }
table td:nth-child(2) { width:20%; font-weight:600; }
table td:nth-child(4) { white-space:nowrap; width:9%; color:#6d6455; font-size:7.4pt; }
table td:nth-child(5) { text-align:center; width:4%; font-weight:700; }
table td:nth-child(6) { text-align:center; width:7%; white-space:nowrap; }

.st { display:inline-block; padding:1px 5px; border-radius:8px; font-size:6.4pt; font-weight:700; letter-spacing:.3px; }
.st.done { background:#7C8B6A; color:#fff; }
.st.part { background:#C9A227; color:#fff; }
.st.todo { background:#e8e2d6; color:#8A8172; }
.pri { display:inline-block; background:#B4573B; color:#fff; padding:1px 4px; border-radius:3px;
       font-size:6.2pt; font-weight:700; letter-spacing:.3px; }
.pri.pri2 { background:#8B2E1B; }
h2 .pri, h3 .pri { vertical-align:middle; }
"""

doc = f"""<!doctype html><html><head><meta charset="utf-8">
<title>Dotasara Agrotech — Master Build Program</title>
<style>{CSS}</style></head><body>{body}</body></html>"""

tmp_html.write_text(doc, encoding="utf-8")

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
subprocess.run([
    CHROME, "--headless", "--disable-gpu", "--no-sandbox",
    "--no-pdf-header-footer",
    f"--print-to-pdf={OUT}", f"file://{tmp_html}",
], check=True, capture_output=True, timeout=180)
print(f"PDF written: {OUT}  ({OUT.stat().st_size/1024:.0f} KB)")
