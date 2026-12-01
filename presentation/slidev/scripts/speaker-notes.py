# Writes speaker-notes.md: every slide note in deck order. Run from presentation/slidev: python3 scripts/speaker-notes.py
import re
order=['slides.md']+[f'pages/{f}' for f in ['01-problem.md','02-architecture.md','03-ingestion.md','04-indexing.md','05-answering.md','06-security-platform.md','07-evaluation.md','08-evolution-pilot.md','appendix.md']]
out=['# Speaker notes','','Generated from the slide comments in `slides.md` and `pages/`. Do not edit here; edit the slide, then run `python3 scripts/speaker-notes.py`.','']
n=0
for f in order:
    s=open(f).read()
    if f=='slides.md': s=s.split('\nsrc:')[0]
    # split slides on separator lines that start a frontmatter block or plain ---
    s=re.sub(r'<pre[\s\S]*?</pre>','',s)
    for m in re.finditer(r'^# (.+)$', s, re.M):
        h=m.group(1); i=s.find('<!--', m.end()); e=s.find('-->', i)
        n+=1
        sec=re.findall(r'<div class="sec[^"]*">([^<]+)</div>', s[:m.start()])
        label=sec[-1] if sec else ''
        note=s[i+4:e].strip()
        out += [f'## {n}. {h}', '', f'*{label}*' if label else '', '', note, '']
open('speaker-notes.md','w').write('\n'.join(out).replace('\n\n\n','\n\n'))
print(n)
