"""Build base.win's content pages into a folder. Usage: python3 -I build.py OUT
(OUT is apps/front to rebuild the site; see README.md)."""
import json, os, re, sys, html

# content.py sits beside this file; -I leaves this folder off the path.
# No __pycache__ left in the repo.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from content import PAGES  # noqa: E402

SITE = "https://base.win"
BOOK = "https://calendar.app.google/UmrChmWmgmzM3AAf9"
DEMO = "https://demo.base.win"

NAV = [("Features", "/features/"), ("Pricing", "/pricing/"), ("Trust", "/trust/"),
       ("Guides", "/guides/"), ("About", "/about/")]


def esc(s):
    return html.escape(s, quote=True)


def pill(h1):
    """[word] in a heading becomes the tilted pill, like the homepage's 'win'."""
    return re.sub(r"\[(.+?)\]", r'<span class="pill">\1</span>', esc(h1).replace("&#x27;", "'"))


def plain(h1):
    return re.sub(r"[\[\]]", "", h1)


def footer_html(pages):
    groups = {}
    for p in pages:
        if p.get("group"):
            groups.setdefault(p["group"], []).append(p)
    order = ["Product", "Who it's for", "Guides", "Company"]
    cols = []
    for g in order:
        items = groups.get(g, [])
        lis = "".join(f'<li><a href="{p["path"]}">{esc(p["nav"])}</a></li>' for p in items)
        if g == "Company":
            lis += ('<li><a href="/privacy.html">Privacy policy</a></li><li><a href="mailto:go@base.win">go@base.win</a></li>'
                    '<li><button type="button" class="linkish" id="cookie-choice">Cookie choice</button></li>')
        cols.append(f'<div><h2>{esc(g)}</h2><ul>{lis}</ul></div>')
    return f"""<footer class="foot"><div class="wrap">
<nav class="cols" aria-label="All pages">{''.join(cols)}</nav>
<div class="small"><p>© 2026 base.win · Made and run from Vancouver, Canada.</p>
<p>A portion of our profits is dedicated to advancing democracy and is donated to charitable organizations that pursue that mission.</p>
<p>Already a client? Sign in at your own base.win address.</p></div>
</div></footer>"""


def header_html(path):
    lis = "".join(
        f'<li><a href="{h}"{" aria-current=\"page\"" if path.startswith(h) else ""}>{esc(t)}</a></li>' for t, h in NAV)
    return f"""<a class="skip" href="#main">Skip to content</a>
<header class="bar"><div class="wrap">
<a class="mark" href="/" aria-label="base.win home">base<i>.win</i></a>
<nav aria-label="Main"><ul>{lis}</ul></nav>
<a class="btn main small" href="/start/">Get started</a>
</div></header>"""


def section_html(s, pages_by_path):
    t = s["type"]
    head = f'<h2>{esc(s["h"])}</h2>' if s.get("h") else ""
    intro = f'<p class="intro">{s["intro"]}</p>' if s.get("intro") else ""
    if t == "prose":
        body = f'<div class="prose">{s["html"]}</div>'
        return f'<section class="band"><div class="narrow">{head}{intro}{body}</div></section>'
    if t == "cards":
        tint = " tint" if s.get("tint") else ""
        items = []
        for it in s["items"]:
            if len(it) == 3:
                title, text, href = it
                items.append(f'<li><div class="card{tint}"><h3><a class="stretch" href="{href}">{esc(title)}</a></h3><p>{text}</p></div></li>')
            else:
                title, text = it
                items.append(f'<li><div class="card{tint}"><h3>{esc(title)}</h3><p>{text}</p></div></li>')
        return f'<section class="band"><div class="wrap">{head}{intro}<ul class="cards">{"".join(items)}</ul></div></section>'
    if t == "links":  # cards built from other pages' own titles and descriptions
        items = []
        for path in s["paths"]:
            p = pages_by_path[path]
            items.append(f'<li><div class="card tint"><h3><a class="stretch" href="{path}">{esc(p["nav"])}</a></h3><p>{esc(p["card"])}</p></div></li>')
        return f'<section class="band"><div class="wrap">{head}{intro}<ul class="cards">{"".join(items)}</ul></div></section>'
    if t == "raw":
        return s["html"]
    if t == "features":
        items = []
        for it in s["items"]:
            lis = "".join(f"<li>{b}</li>" for b in it.get("bullets", []))
            ul = f'<ul class="ticks">{lis}</ul>' if lis else ""
            items.append(f'<li><article class="card feature" id="{it["id"]}"><h3>{esc(it["title"])}</h3><p>{it["text"]}</p>{ul}</article></li>')
        return f'<section class="band"><div class="wrap">{head}{intro}<ul class="cards wide">{"".join(items)}</ul></div></section>'
    if t == "plans":
        items = []
        for pl in s["items"]:
            lis = "".join(f"<li>{b}</li>" for b in pl["includes"])
            hl = " highlight" if pl.get("highlight") else ""
            items.append(f'<li><article class="card plan{hl}"><h3>{esc(pl["name"])}</h3><p class="price">{pl["price"]}</p>{('<p class="fee">' + pl["fee"] + '</p>') if pl.get("fee") else ""}<p>{pl["for"]}</p><ul class="ticks">{lis}</ul></article></li>')
        note = f'<p class="note">{s["note"]}</p>' if s.get("note") else ""
        return f'<section class="band"><div class="wrap">{head}{intro}<ul class="cards plans">{"".join(items)}</ul>{note}</div></section>'
    if t == "stats":
        lis = "".join(f'<li><b>{esc(a)}</b>{esc(b)}</li>' for a, b in s["items"])
        return f'<section class="band"><div class="wrap">{head}{intro}<ul class="stats">{lis}</ul></div></section>'
    if t == "steps":
        lis = "".join(f'<li><h3>{esc(a)}</h3><p>{b}</p></li>' for a, b in s["items"])
        return f'<section class="band"><div class="narrow">{head}{intro}<ol class="steps">{lis}</ol></div></section>'
    if t == "table":
        th = "".join(f'<th scope="col">{esc(c)}</th>' for c in s["cols"])
        rows = "".join(
            f'<tr><th scope="row">{esc(r[0])}</th>' + "".join(f"<td>{c}</td>" for c in r[1:]) + "</tr>" for r in s["rows"])
        note = f'<p class="note">{s["note"]}</p>' if s.get("note") else ""
        return f'<section class="band"><div class="wrap">{head}{intro}<div class="table-wrap"><table><thead><tr>{th}</tr></thead><tbody>{rows}</tbody></table></div>{note}</div></section>'
    if t == "faq":
        ds = "".join(f'<details><summary>{esc(q)}</summary><div><p>{a}</p></div></details>' for q, a in s["items"])
        return f'<section class="band faq"><div class="narrow">{head}{intro}{ds}</div></section>'
    if t == "checklist":
        blocks = []
        for sub, items in s["groups"]:
            lis = "".join(f"<li>{i}</li>" for i in items)
            blocks.append(f'<h3>{esc(sub)}</h3><ul class="checklist">{lis}</ul>')
        return f'<section class="band"><div class="narrow prose">{head}{intro}{"".join(blocks)}</div></section>'
    raise ValueError(t)


def crumbs(p, pages_by_path):
    trail = [("Home", "/")]
    parts = [x for x in p["path"].strip("/").split("/") if x]
    acc = "/"
    for part in parts[:-1]:
        acc += part + "/"
        if acc in pages_by_path:
            trail.append((pages_by_path[acc]["nav"], acc))
    trail.append((p["nav"], p["path"]))
    return trail


def page_html(p, pages, pages_by_path):
    url = SITE + p["path"]
    trail = crumbs(p, pages_by_path)
    graph = [{
        "@type": "BreadcrumbList",
        "itemListElement": [{"@type": "ListItem", "position": i + 1, "name": n, "item": SITE + h}
                            for i, (n, h) in enumerate(trail)]
    }]
    if p.get("kind") == "guide":
        graph.append({"@type": "Article", "headline": plain(p["h1"]), "description": p["desc"],
                      "mainEntityOfPage": url,
                      "image": SITE + "/og-image.png",
                      "author": {"@id": SITE + "/#organization"}, "publisher": {"@id": SITE + "/#organization"}})
    else:
        graph.append({"@type": "WebPage", "name": p["title"], "url": url, "description": p["desc"],
                      "isPartOf": {"@id": SITE + "/#website"}, "about": {"@id": SITE + "/#organization"}})
    ld = json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False, indent=1)

    crumbs_html = "".join(
        f'<li>{"<a href=\"" + h + "\">" + esc(n) + "</a>" if i < len(trail) - 1 else "<span aria-current=\"page\">" + esc(n) + "</span>"}</li>'
        for i, (n, h) in enumerate(trail))
    kicker = f'<span class="kicker">{esc(p["kicker"])}</span>' if p.get("kicker") else ""
    hue = f' style="--hue:var(--{p["hue"]})"' if p.get("hue") else ""
    ctas = p.get("ctas", "both")
    hero_btns = ('<a class="btn main" href="/start/">Start your campaign</a>'
                 f'<a class="btn" href="{DEMO}" target="_blank" rel="noopener noreferrer">Try the demo<span class="sr"> (opens in a new tab)</span><span aria-hidden="true">↗</span></a>')
    hero_btn_html = f'<div class="btns">{hero_btns}</div>' if p.get("hero_buttons", True) else ""
    sections = "".join(section_html(s, pages_by_path) for s in p["sections"])
    cta_h = p.get("cta_h", "Start your campaign today")
    cta_p = p.get("cta_p", "Your app, your web address and your own walled database, set up for you. Or click through the demo first.")
    cta_html = "" if p.get("no_cta") else f'''<section class="cta"><div class="wrap">
<h2>{esc(cta_h)}</h2>
<p>{esc(cta_p)}</p>
<div class="btns">{hero_btns}</div>
</div></section>'''
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(p["title"])}</title>
<meta name="description" content="{esc(p["desc"])}">
<link rel="canonical" href="{url}">
<meta name="color-scheme" content="light dark">{'<meta name="robots" content="noindex">' if p.get("noindex") else ""}
<meta name="theme-color" content="#ffe680">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-96x96.png" type="image/png" sizes="96x96">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta property="og:type" content="{"article" if p.get("kind") == "guide" else "website"}">
<meta property="og:site_name" content="base.win">
<meta property="og:title" content="{esc(p["title"])}">
<meta property="og:description" content="{esc(p["desc"])}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{SITE}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/assets/site.css">
<script type="application/ld+json">
{ld}
</script>
<script src="/assets/consent.js" defer></script>
</head>
<body>
{header_html(p["path"])}
<main id="main">
<div class="hero"{hue}><div class="wrap">
<nav class="crumbs" aria-label="Breadcrumb"><ol>{crumbs_html}</ol></nav>
{kicker}
<h1>{pill(p["h1"])}</h1>
<p class="lead">{p["lead"]}</p>
{hero_btn_html}
</div></div>
{sections}
{cta_html}
</main>
{footer_html(pages)}
{COOKIES}
{p.get("scripts", "")}
</body>
</html>
"""


# The cookie choice, worded as on the homepage; assets/consent.js shows it.
COOKIES = """<div class="cookies" id="cookies" role="region" aria-label="Cookie choice" hidden>
  <p>May we use Google's cookies? They show us how people use base.win and which of our ads bring them here.</p>
  <div class="acts">
    <button type="button" class="btn small" id="cookies-yes">Accept</button>
    <button type="button" class="btn small" id="cookies-no">No thanks</button>
  </div>
</div>"""


def main(out):
    pages_by_path = {p["path"]: p for p in PAGES}
    for p in PAGES:
        d = os.path.join(out, p["path"].strip("/"))
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "index.html"), "w") as f:
            f.write(page_html(p, PAGES, pages_by_path))
    # sitemap
    urls = ["/"] + [p["path"] for p in PAGES if not p.get("noindex")] + ["/privacy.html"]
    # No lastmod: the public site carries no dates.
    body = "".join(f"  <url><loc>{SITE}{u}</loc></url>\n" for u in urls)
    with open(os.path.join(out, "sitemap.xml"), "w") as f:
        # No XML declaration (optional; UTF-8 is the default): the public site
        # names no version, not even XML's (front-no-version.test.js).
        f.write(f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{body}</urlset>\n')
    print(len(PAGES), "pages")


if __name__ == "__main__":
    main(sys.argv[1])
