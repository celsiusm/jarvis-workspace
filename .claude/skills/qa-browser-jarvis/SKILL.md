---
name: qa-browser-jarvis
description: Check a Jarvis Workspace change in a real browser (Playwright) on an isolated server, plus the full test run. Use it before closing any frontend or user-visible change.
---

# Browser QA for Jarvis Workspace

## An isolated server (never the person's, port 3000)
```bash
scripts/sandbox.sh 5790          # own HOME, data, tmux and a demo git project; Ctrl+C cleans it all up
```
Run it in the background, wait for «Sandbox ready: <url>». Frontend edits show on reload; for Python edits start it again. If you must look at the person's instance, add `&qa=1` to the URL: you only watch, and don't resize or steal their terminals.

## Playwright
```python
from playwright.sync_api import sync_playwright
UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36'
with sync_playwright() as p:
    b = p.chromium.launch()
    c = b.new_context(viewport={'width': 1440, 'height': 900}, user_agent=UA, color_scheme='dark')
    c.add_init_script("localStorage.setItem('jarvis.lang','es')")
    g = c.new_page()
    g.on('console', lambda m: print('console', m.text) if m.type == 'error' else None)
    g.on('pageerror', lambda e: print('PAGEERROR', e))
    g.goto('http://127.0.0.1:5790/workspace?id=1'); g.wait_for_timeout(3000)
    g.screenshot(path='out.png')
```
- The user agent matters: a headless one is treated as an observer and terminals keep their old size. Device scale stays at 1: at 2 the xterm canvas comes out blank in headless.
- Look at the picture. Dark and light (`JarvisThemes.aplicar({modo:'light'})`), 1440 and 1100 px, Spanish and English (`JarvisI18n.set('en')`), and the error path, not only the happy one. Zero red console errors at the end.
- In a headless browser a drag drops frames: check where things end up, not how smooth it looks.

## Handles
`JarvisDock.open('preview'|'review'|'files'|'jarvis')` / `.close()` · `JarvisSettings.open('apariencia'|'avisos'|'voz'|'atajos'|'cuentas'|'agentes'|'memoria')` · `JarvisShell.abrirAgente(id)` / `.abrirProyecto(id)` · `JarvisPaleta.abrir()` · `JarvisVista.alternar()` · `JarvisServicios.abrir()` · `JarvisPublicar.abrir()` · `JarvisAbrirArchivo(path, line)` · `window.terminalesXterm`

## All the tests
The commands are in the root `AGENTS.md`. Split pytest in parts and run them at the same time, each with its own `TMUX_TMPDIR`.
