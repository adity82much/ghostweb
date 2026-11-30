"""Theme persistence, accessibility, shared palettes, and responsive previews."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import subprocess
import threading
import unittest

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ARTICLE = "/writing/how-to-build-a-brand-voice/"


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


class ThemeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        subprocess.run(["node", "scripts/build-writing.mjs"], cwd=ROOT, check=True, capture_output=True)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT / "dist")))
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}"
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(channel=os.environ.get("GHOSTWEB_BROWSER_CHANNEL") or None)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def setUp(self):
        self.context = self.browser.new_context(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce", color_scheme="light")
        self.page = self.context.new_page()
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))

    def tearDown(self):
        self.context.close()
        self.assertEqual(self.errors, [])

    def test_keyboard_toggle_persists_across_reload_library_and_article(self):
        self.page.goto(self.url)
        toggle = self.page.locator("[data-theme-toggle]")
        expect(toggle).to_have_attribute("aria-label", "Switch to dark mode")
        toggle.focus()
        toggle.press("Enter")
        expect(toggle).to_be_focused()
        expect(toggle).to_have_attribute("aria-pressed", "true")
        expect(toggle).to_have_text("Dark")
        self.assertEqual(self.page.evaluate('localStorage.getItem("ghostweb-theme")'), "dark")
        self.page.reload()
        for route in ["/", "/writing/", ARTICLE]:
            self.page.goto(self.url + route)
            expect(self.page.locator("html")).to_have_attribute("data-theme", "dark")
            expect(self.page.locator('meta[name="theme-color"]')).to_have_attribute("content", "#070f1c")
            expect(self.page.get_by_role("button", name="Switch to light mode")).to_be_visible()
            self.assertEqual(self.page.locator("body").evaluate("e => getComputedStyle(e).backgroundColor"), "rgb(7, 15, 28)")
        self.page.get_by_role("button", name="Switch to light mode").press("Space")
        self.page.goto(self.url)
        expect(self.page.locator("html")).to_have_attribute("data-theme", "light")
        expect(self.page.locator('meta[name="theme-color"]')).to_have_attribute("content", "#f7f8f2")

    def test_system_theme_is_live_until_user_explicitly_chooses(self):
        self.page.emulate_media(color_scheme="dark")
        self.page.goto(self.url)
        expect(self.page.locator("html")).to_have_attribute("data-theme", "dark")
        self.page.emulate_media(color_scheme="light")
        expect(self.page.locator("html")).to_have_attribute("data-theme", "light")
        self.page.get_by_role("button", name="Switch to dark mode").click()
        self.page.emulate_media(color_scheme="dark")
        self.page.emulate_media(color_scheme="light")
        expect(self.page.locator("html")).to_have_attribute("data-theme", "dark")

    def test_saved_theme_is_applied_before_styles_load(self):
        self.context.add_init_script('localStorage.setItem("ghostweb-theme", "dark")')
        for route in ["/", "/writing/", ARTICLE]:
            self.page.goto(self.url + route, wait_until="commit")
            self.page.wait_for_function('document.documentElement.dataset.theme === "dark"')
            self.assertTrue(self.page.evaluate('''() => {
                const theme = document.querySelector('script[src="/theme.js"]');
                const style = document.querySelector('style, link[rel="stylesheet"]');
                return !theme.defer && !theme.async && !!(theme.compareDocumentPosition(style) & Node.DOCUMENT_POSITION_FOLLOWING);
            }'''))

    def test_blocked_or_invalid_storage_does_not_break_switching(self):
        self.context.add_init_script('''Object.defineProperty(window, "localStorage", {
            get() { throw new DOMException("Blocked", "SecurityError"); }
        });''')
        self.page.goto(self.url)
        self.page.get_by_role("button", name="Switch to dark mode").click()
        expect(self.page.locator("html")).to_have_attribute("data-theme", "dark")
        self.page.get_by_role("button", name="Switch to light mode").click()
        expect(self.page.locator("html")).to_have_attribute("data-theme", "light")

    def test_tabs_sync_and_clearing_preference_restores_system(self):
        self.page.goto(self.url)
        other = self.context.new_page()
        other.goto(self.url + "/writing/")
        self.page.get_by_role("button", name="Switch to dark mode").click()
        expect(other.locator("html")).to_have_attribute("data-theme", "dark")
        self.page.evaluate('localStorage.removeItem("ghostweb-theme")')
        expect(other.locator("html")).to_have_attribute("data-theme", "light")
        self.page.evaluate('localStorage.setItem("ghostweb-theme", "invalid")')
        self.page.reload()
        expect(self.page.locator("html")).to_have_attribute("data-theme", "light")

    def test_both_themes_fit_all_pages_and_mobile_controls(self):
        directory = os.environ.get("GHOSTWEB_SCREENSHOTS")
        for theme in ["light", "dark"]:
            self.page.emulate_media(color_scheme=theme)
            for name, route in [("home", "/"), ("library", "/writing/"), ("article", ARTICLE)]:
                self.page.goto(self.url + route, wait_until="networkidle")
                self.page.evaluate("document.fonts.ready")
                for width in [320, 360, 390, 620, 768, 900, 1024, 1100, 1200, 1280, 1440, 1920]:
                    with self.subTest(theme=theme, route=route, width=width):
                        self.page.set_viewport_size({"width": width, "height": 1000})
                        self.page.evaluate("window.scrollTo(0, 0)")
                        self.assertFalse(self.page.evaluate("document.documentElement.scrollWidth > innerWidth"))
                        toggle = self.page.locator("[data-theme-toggle]")
                        expect(toggle).to_be_in_viewport()
                        box = toggle.bounding_box()
                        self.assertGreaterEqual(box["height"], 44)
                        self.assertLessEqual(box["x"] + box["width"], width)
                        if directory and width in [390, 1440]:
                            output = Path(directory)
                            output.mkdir(parents=True, exist_ok=True)
                            self.page.screenshot(path=str(output / f"{name}-{theme}-{width}.png"), full_page=True)
            self.page.goto(self.url)
            self.page.set_viewport_size({"width": 390, "height": 844})
            self.page.locator("#burger").click()
            expect(self.page.locator("#mobileMenu")).to_be_visible()
            self.page.locator('[data-theme-toggle]').click()
            expect(self.page.locator("#mobileMenu")).to_be_visible()

    def test_theme_text_contrast(self):
        # Shared semantic pairs must meet WCAG AA for normal-size text in both palettes.
        for theme in ["light", "dark"]:
            self.page.emulate_media(color_scheme=theme)
            self.page.goto(self.url)
            results = self.page.evaluate('''() => {
                const css = getComputedStyle(document.documentElement);
                const luminance = name => {
                    const hex = css.getPropertyValue(name).trim().slice(1);
                    const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
                        .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
                    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
                };
                return [['--ink', '--paper'], ['--ink-mute', '--card'], ['--ink-mute', '--section-tint'],
                    ['--ink-strong', '--card'], ['--blue-deep', '--blue-wash'], ['--button-fg', '--button-bg'],
                    ['--button-fg', '--button-hover'], ['--cta-body', '--cta-bg'], ['--ink-mute', '--feature-bg'],
                    ['--warn', '--card']].map(pair => {
                        const a = luminance(pair[0]), b = luminance(pair[1]);
                        return {pair, contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05)};
                    });
            }''')
            for result in results:
                self.assertGreaterEqual(result["contrast"], 4.5, f"{theme}: {result}")

    def test_dark_interactive_surfaces_and_form(self):
        self.page.emulate_media(color_scheme="dark")
        self.page.goto(self.url)
        for tab in self.page.locator(".tab").all():
            tab.click()
            expect(tab).to_have_attribute("aria-selected", "true")
        self.page.locator("#viewAi").click()
        expect(self.page.locator("#engineOut .answer")).to_be_visible()
        self.page.locator('[data-p="1"]').click()
        expect(self.page.locator("#voiceText")).to_contain_text("reporting feature")
        self.page.locator(".faq-q").first.click()
        expect(self.page.locator(".faq-a").first).to_have_attribute("aria-hidden", "false")
        self.page.locator("#fName").fill("Ada")
        self.page.locator("#fEmail").fill("ada@example.com")
        self.page.locator("#pickWrap label").first.click()
        self.page.locator("#sendBtn").click()
        expect(self.page.locator("#sentMsg")).to_contain_text("Thanks Ada")
        for selector in [".draft", ".panel:visible", ".answer", ".scorecard", ".voice-out", ".faq-a p", ".form-card", ".field", ".free-card", ".reading-index"]:
            color = self.page.locator(selector).first.evaluate("el => getComputedStyle(el).backgroundColor")
            channels = [int(v.strip()) for v in color[color.index("(") + 1:-1].split(",")[:3]]
            self.assertLess(max(channels), 70, f"A light surface leaked into dark mode: {selector}: {color}")

    def test_theme_button_is_hidden_without_javascript(self):
        context = self.browser.new_context(java_script_enabled=False)
        try:
            page = context.new_page()
            for route in ["/", "/writing/", ARTICLE]:
                page.goto(self.url + route)
                expect(page.locator("[data-theme-toggle]")).to_be_hidden()
                expect(page.locator("h1")).to_be_visible()
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main()
