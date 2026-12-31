# /// script
# dependencies = ["playwright"]
# ///
"""Exercise short links across browser profiles against the Pages build and Worker."""

import re
import sys

from playwright.sync_api import Browser, expect, sync_playwright


def check(browser: Browser, site: str):
    page = browser.new_page(reduced_motion="reduce")
    page.set_default_timeout(20000)
    errors = []
    requests = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: requests.append(r.method) if "/rooms" in r.url else None)
    page.add_init_script("""
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async url => { window.shared = url; } }
        });
        Object.defineProperty(navigator, "share", {
          value: async ({url}) => { window.shared = url; }
        });
    """)
    hud = page.locator(".hud")
    reader = page.locator(".reader[open]")
    page.goto(site + "/at/1")
    hud.get_by_role("button", name="Search").click()
    text = page.get_by_role("textbox", name="Text", exact=True)
    page.get_by_text("Among random characters").click()
    text.fill("the clock struck nine")
    text.press("Enter")
    expect(page).to_have_url(re.compile(r"/at/@[0-9a-f]{32}$"))
    base = page.url
    name = hud.locator(".plaque").text_content()
    hud.get_by_role("button", name="Browse").click()
    expect(hud).to_have_attribute("data-mode", "shelf")
    wall = page.url
    assert wall.startswith(base + ".")
    page.keyboard.press("Enter")
    expect(reader).to_be_visible()
    expect(reader.locator("mark").first).to_be_visible()
    book = page.url
    assert book.startswith(wall + ".")
    reader.get_by_role("button", name="Share", exact=True).click()
    page.wait_for_function("url => window.shared === url", arg=book)
    reader.get_by_role("button", name="Bookmark", exact=True).click()
    reference = reader.get_by_role("link", name="Full reference").get_attribute("href")
    assert reference == "/fullref.html#" + book.split("/at/")[1]
    assert requests == ["POST"], requests
    print("Search, wall, book, Share and bookmark used one upload.", flush=True)

    other = browser.new_page(reduced_motion="reduce")
    other.on("pageerror", lambda error: errors.append(str(error)))
    other.goto(book)
    opened = other.locator(".reader[open]")
    expect(opened.locator("mark").first).to_be_visible()
    expect(other.locator(".hud .plaque")).to_have_text(name)
    assert other.evaluate("localStorage.getItem('babel.bookmarks')") is None
    expect(other).to_have_url(book)
    other.goto(site + reference)
    other.wait_for_function("document.querySelector('pre').textContent.length > 1300000")
    assert other.evaluate("document.querySelector('pre').textContent.endsWith(" +
                          repr(book[len(base):]) + ")")
    other.goto(wall)
    expect(other.locator(".hud")).to_have_attribute("data-mode", "shelf")
    other.goto(base + "-3.2.2.19.1")
    expect(opened.locator("h2")).to_have_text("Wall 2, Shelf 2, Book 19")
    expect(other).to_have_url(base + "-3.2.2.19.1")
    other.close()
    print("Clean profile resolved the search, full reference, wall and offset.", flush=True)

    # Expired public link must not replace the existing local save.
    saved = page.evaluate("localStorage.getItem('babel.game')")
    page.route("**/rooms/**", lambda route: route.fulfill(
        status=404, headers={"Access-Control-Allow-Origin": site}))
    page.route("**/rooms", lambda route: route.fulfill(
        status=429, headers={"Access-Control-Allow-Origin": site}))
    page.goto(book)
    expect(page.locator(".toast")).to_have_text("This link has expired")
    assert page.evaluate("localStorage.getItem('babel.game')") == saved
    page.get_by_role("button", name="Bookmarks", exact=True).click()
    page.locator(".bookmarks .go").first.click()
    expect(reader.locator("mark").first).to_be_visible()
    expect(page).to_have_url(site + "/")
    reader.get_by_role("button", name="Share", exact=True).click()
    expect(page.locator(".toast")).to_contain_text("Too many requests")
    assert not page.evaluate("window.shared")
    page.unroute("**/rooms")
    reader.get_by_role("button", name="Share", exact=True).click()
    expect(page).to_have_url(book)
    page.wait_for_function("url => window.shared === url", arg=book)
    assert not errors, errors
    print("Expired link preserved the game. A local bookmark reopened and restored the link.", flush=True)
    page.close()


if __name__ == "__main__":
    expect.set_options(timeout=20000)
    with sync_playwright() as playwright:
        for engine, options in (
            (playwright.chromium, {"channel": "chrome", "args": ["--enable-gpu"]}),
            (playwright.webkit, {}),
        ):
            browser = engine.launch(**options)
            check(browser, sys.argv[1].rstrip("/"))
            browser.close()
