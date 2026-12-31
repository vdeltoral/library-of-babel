# /// script
# dependencies = ["playwright"]
# ///
"""Browser regressions. Run with the URL of a local game or Pages preview.

    uv run tools/test_game.py http://127.0.0.1:4173
"""

import sys

from playwright.sync_api import Page, expect, sync_playwright


def play(page: Page):
    menu = page.get_by_role("navigation", name="Main menu")
    expect(menu.get_by_role("button")).to_have_text(["Play", "Bookmarks", "Settings"])
    button = menu.get_by_role("button", name="Play", exact=True)
    expect(button).to_be_focused()
    page.keyboard.press("Enter")


def check_links(page: Page, site: str):
    hud = page.locator(".hud")
    reader = page.locator(".reader[open]")
    number = reader.get_by_role("textbox", name="Page")
    room = site + "/at/1"
    wall = room + ".2"
    book = wall + ".2.19"
    # Keep Share inside the test browser, off the system clipboard.
    page.add_init_script("""
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async url => { window.shared = url; } }
        });
        Object.defineProperty(navigator, "share", {
          value: async ({url}) => { window.shared = url; }
        });
    """)

    def share(view, url):
        expect(page).to_have_url(url)
        view.get_by_role("button", name="Share", exact=True).click()
        page.wait_for_function("url => window.shared === url", arg=url)

    page.goto(book)
    expect(number).to_have_value("1")
    expect(reader.locator("h2")).to_have_text("Wall 2, Shelf 2, Book 19")
    share(reader, book + ".1")
    page.reload()
    expect(number).to_have_value("1")
    page.keyboard.press("Escape")
    share(hud, wall)
    page.reload()
    expect(hud).to_have_attribute("data-mode", "shelf")
    expect(reader).to_have_count(0)
    page.keyboard.press("ArrowRight")
    expect(hud.locator(".volume")).to_contain_text("Wall 2,")
    page.keyboard.press("Escape")
    share(hud, room)
    page.reload()
    expect(hud).to_have_attribute("data-mode", "walk")
    expect(hud.locator(".plaque")).to_have_text("Room 1")

    def go(url):
        hud.get_by_role("button", name="Go to room").click()
        address = page.get_by_role("textbox", name="Room name")
        address.fill(url)
        address.press("Enter")

    go(book + ".410")
    expect(number).to_have_value("410")
    share(reader, book + ".410")
    take = reader.get_by_role("button", name="Take", exact=True)
    take.click()
    expect(page).to_have_url(room)

    # A pasted link must not return or duplicate a book in the player's arm.
    go(book + ".2")
    expect(number).to_have_value("2")
    expect(take).to_be_hidden()
    page.keyboard.press("Escape")
    expect(page).to_have_url(wall)
    page.keyboard.press("Escape")
    expect(hud.get_by_role("button", name="Read book")).to_be_visible()

    go(room + ".4")
    expect(hud).to_have_attribute("data-mode", "shelf")
    share(hud, room + ".4")
    page.close()


def check_game(page: Page, site: str):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    reader = page.locator(".reader[open]")
    number = reader.get_by_role("textbox", name="Page")
    hud = page.locator(".hud")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    page.goto(site + "/at/1.4.3.16.2")
    expect(number).to_have_value("2")
    number.fill("410")
    number.press("Enter")
    expect(button("Next page")).to_be_disabled()
    page.set_viewport_size({"width": 320, "height": 568})
    expect(reader.locator(".book > .right .folio")).to_have_text("410")
    expect(number).to_have_value("410")
    expect(reader.get_by_role("link", name="Full reference")).to_be_in_viewport(ratio=1)
    page.keyboard.press("ArrowLeft")
    expect(number).to_have_value("409")

    # Resume from the home page, where the URL has no book or page number.
    page.goto(site)
    play(page)
    expect(number).to_have_value("409")
    button("Take").click()
    hud.get_by_role("button", name="Up: room 101").click()
    expect(hud.locator(".plaque")).to_have_text("Room 101")
    button("Read book").click()
    expect(number).to_have_value("409")
    button("Bookmark").click()
    button("Put back").click()
    hud.get_by_role("button", name="Bookmarks").click()
    expect(page.locator(".bookmarks .go strong")).to_have_text("Room 1")
    page.keyboard.press("Escape")

    # A paused descent must reach its original destination.
    page.keyboard.press("f")
    expect(hud).to_have_attribute("data-mode", "climb")
    page.keyboard.press("Escape")
    play(page)
    expect(hud).to_have_attribute("data-mode", "walk")
    expect(hud.locator(".plaque")).to_have_text("Room 1")
    assert not errors, errors


def check_storage(page: Page, site: str):
    page.add_init_script("""
        Object.defineProperty(window, "localStorage", {
          get() { throw new DOMException("Blocked", "SecurityError"); }
        });
    """)
    page.goto(site)
    play(page)
    page.locator(".hud").get_by_role("button", name="Bookmarks").click()
    page.get_by_role("button", name="Add this room").click()
    expect(page.locator(".toast")).to_have_text("Couldn't save bookmarks")


if __name__ == "__main__":
    site = sys.argv[1].rstrip("/")
    expect.set_options(timeout=15000)
    with sync_playwright() as playwright:
        for engine, options in (
            (playwright.chromium, {"channel": "chrome", "args": ["--enable-gpu"]}),
            (playwright.webkit, {}),
        ):
            browser = engine.launch(**options)
            check_links(browser.new_page(viewport={"width": 360, "height": 640}), site)
            check_game(browser.new_page(), site)
            check_storage(browser.new_page(), site)
            browser.close()
