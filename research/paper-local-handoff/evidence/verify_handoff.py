"""Run with Python and Playwright Chromium. Use CHROME_PATH for a preinstalled browser."""
from pathlib import Path
import hashlib
import json
import os
import re
import shutil
import tempfile
from playwright.sync_api import sync_playwright

BASE = Path(__file__).resolve().parent

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def apply_style(version, directory):
    jsx = (BASE / f"paper-{version}.jsx").read_text()
    # This single reviewed mapping belongs to the example; it is not a generic JSX converter.
    root = jsx.split("<div style={{", 1)[1].split("}}>", 1)[0]
    radius = re.search(r"borderRadius: '(\d+)px'", root).group(1)
    (directory / "generated.css").write_text(f":root {{ --frame-radius: {radius}px; }}\n")

def measure(page, path, width, scale=1):
    page.set_viewport_size({"width": width, "height": 600})
    page.goto(path.as_uri())
    session = page.context.new_cdp_session(page)
    session.send("Emulation.setPageScaleFactor", {"pageScaleFactor": scale})
    values = page.evaluate("""() => {
      const root=document.querySelector('main') || document.querySelector('body > div')
      const list=root.children[1], first=list.children[0], second=list.children[1]
      const rect=el=>el.getBoundingClientRect()
      const before=first.innerText
      first.click()
      return { width:innerWidth, zoom:visualViewport.scale, rootWidth:rect(root).width,
        rootHeight:rect(root).height, scrollWidth:document.documentElement.scrollWidth,
        flow:Math.round(rect(second).top-rect(first).top)>5?'column':'row',
        gap:getComputedStyle(list).gap, radius:getComputedStyle(root).borderRadius,
        paths:root.querySelectorAll('svg path').length, buttons:root.querySelectorAll('button').length,
        toggled:before!==first.innerText, title:root.firstElementChild.innerText }
    }""")
    session.detach()
    return values

def main():
    with tempfile.TemporaryDirectory() as temporary, sync_playwright() as p:
        temp = Path(temporary)
        shutil.copytree(BASE / 'developer', temp / 'app')
        script = temp / 'app' / 'TaskRow.js'
        result = {"handwritten_sha256": digest(script), "measurements": {}}
        opts = {"executable_path":os.environ["CHROME_PATH"]} if os.environ.get("CHROME_PATH") else {}
        browser = p.chromium.launch(**opts)
        ctx = browser.new_context(offline=True)
        requests = []
        ctx.on("request", lambda request: requests.append(request.url) if request.url.startswith(("http:", "https:")) else None)
        page = ctx.new_page()
        for label, path in [("source",BASE/"source.html"),("paperV1",BASE/"rendered-v1.html"),("paperV2",BASE/"rendered-v2.html")]:
            runs = [measure(page,path,w) for w in (375,520,521,800)]
            runs.append(measure(page,path,800,2))
            result["measurements"][label] = runs
        history = []
        for version in ("v1","v2","v1"):
            apply_style(version,temp/"app")
            measured=measure(page,temp/"app"/"index.html",375)
            assert measured["toggled"] and measured["flow"] == "column"
            assert digest(script) == result["handwritten_sha256"]
            history.append({"applied":version,"css_sha256":digest(temp/"app"/"generated.css"),"radius":measured["radius"], "click":measured["toggled"]})
        assert history[0] == history[2] and history[0]["css_sha256"]!=history[1]["css_sha256"]
        assert all(r["rootWidth"]==640 for r in result["measurements"]["paperV2"])
        assert result["measurements"]["source"][1]["flow"] == "column" and result["measurements"]["source"][2]["flow"] == "row"
        result.update({"apply_update_rollback":history,"browser":browser.version,"http_requests":requests,"context_offline":True})
        assert not requests
        browser.close()
        print(json.dumps(result,indent=2,ensure_ascii=False))

if __name__ == "__main__":
    main()
