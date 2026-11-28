"""Browser checks for actual generated internal and external post fixtures."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


class WritingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        scratch = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp" / "opencode"
        scratch.mkdir(parents=True, exist_ok=True)
        cls.temp = tempfile.TemporaryDirectory(prefix="ghostweb-writing-browser-", dir=scratch)
        cls.output = Path(cls.temp.name) / "dist"
        subprocess.run(["node", "tests/writing-fixture.mjs", str(cls.output)], cwd=ROOT, check=True, capture_output=True, text=True)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(cls.output)))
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
        cls.temp.cleanup()

    def setUp(self):
        self.context = self.browser.new_context(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
        self.page = self.context.new_page()
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.goto(self.url + "/writing/", wait_until="networkidle")

    def tearDown(self):
        self.context.close()
        self.assertEqual(self.errors, [])

    def test_catalog_filters_search_reset_and_keyboard(self):
        self.assertEqual(self.page.locator('[data-state="published"]').count(), 3)
        self.page.locator('[data-writing-filter="blog"]').focus()
        self.page.locator('[data-writing-filter="blog"]').press("Enter")
        self.assertEqual(self.page.locator('[data-writing-card]:visible').count(), 1)
        self.page.locator('[data-writing-destination]').select_option("external")
        expect(self.page.locator('[data-writing-empty]')).to_be_visible()
        self.page.locator('[data-writing-reset]').click()
        expect(self.page.locator('[data-writing-filter="all"]')).to_be_focused()
        self.page.locator('[data-writing-search]').fill("PRICING")
        self.assertEqual(self.page.locator('[data-writing-card]:visible').count(), 1)
        expect(self.page.locator('[data-writing-results]')).to_have_text("1 published piece")
        self.page.locator('[data-writing-search]').fill("<img onerror=alert(1)>")
        expect(self.page.locator('[data-writing-empty]')).to_be_visible()

    def test_hosted_blog_reader_toc_and_back_link(self):
        self.page.locator('a.writing-card-title[href="/writing/clear-thinking/"]').click()
        expect(self.page.locator('h1')).to_have_text("Clear thinking, clear writing")
        expect(self.page.locator('.writing-prose')).to_contain_text("Opening paragraph")
        expect(self.page.locator('.writing-byline')).to_contain_text("Test Writer")
        self.page.locator('.writing-toc a').first.click()
        expect(self.page).to_have_url(self.url + "/writing/clear-thinking/#section-1")
        self.page.locator('.writing-endnote a').click()
        expect(self.page).to_have_url(self.url + "/writing/")

    def test_article_has_static_metadata_and_drafts_are_absent(self):
        self.page.goto(self.url + "/writing/longer-argument/")
        expect(self.page.locator('meta[property="og:type"]')).to_have_attribute("content", "article")
        expect(self.page.locator('link[rel="canonical"]')).to_have_attribute("href", "https://ghostweb-adv1.vercel.app/writing/longer-argument/")
        expect(self.page.locator('meta[property="og:image"]')).to_have_attribute("content", "https://ghostweb-adv1.vercel.app/assets/writing/article-cover.png")
        response = self.page.request.get(self.url + "/writing/never-public/")
        self.assertEqual(response.status, 404)
        response = self.page.request.get(self.url + "/content/writing.json")
        self.assertEqual(response.status, 404)

    def test_external_preview_opens_original_not_a_duplicate_local_post(self):
        card = self.page.locator('[data-format="linkedin"]')
        expect(card.locator('.writing-description')).to_have_text("Original OG description used by a synthetic external preview.")
        link = card.locator('a.writing-card-title')
        expect(link).to_have_attribute("rel", "noopener noreferrer")
        self.context.route('https://www.linkedin.com/**', lambda route: route.fulfill(status=200, content_type='text/html', body='<h1>Mock original source</h1>'))
        with self.page.expect_popup() as popup:
            link.click()
        expect(popup.value).to_have_url("https://www.linkedin.com/posts/ghostweb-test-fixture")
        popup.value.close()
        expect(self.page).to_have_url(self.url + "/writing/")

    def test_broken_source_image_uses_local_cover(self):
        image = self.page.locator('[data-format="linkedin"] img')
        image.evaluate('el => { el.src = "/missing-cover.jpg"; }')
        expect(image).to_have_attribute("src", "/assets/writing/linkedin-cover.svg")
        self.page.wait_for_function('document.querySelector("[data-format=linkedin] img").naturalWidth > 0')

    def test_reader_and_catalog_work_without_javascript(self):
        context = self.browser.new_context(java_script_enabled=False)
        try:
            page = context.new_page()
            page.goto(self.url + "/writing/")
            expect(page.locator('[data-writing-controls]')).not_to_be_visible()
            self.assertEqual(page.locator('a.writing-card-title').count(), 3)
            page.locator('a[href="/writing/clear-thinking/"]').first.click()
            expect(page.locator('.writing-prose')).to_contain_text("Opening paragraph")
        finally:
            context.close()

    def test_catalog_and_reader_responsive(self):
        for route in ["/writing/", "/writing/clear-thinking/"]:
            self.page.goto(self.url + route)
            for width in [320, 390, 620, 768, 1024, 1440]:
                with self.subTest(route=route, width=width):
                    self.page.set_viewport_size({"width": width, "height": 1000})
                    self.assertFalse(self.page.evaluate('document.documentElement.scrollWidth > innerWidth'), f"Overflow at {width}px")
        directory = os.environ.get("GHOSTWEB_SCREENSHOTS")
        if directory:
            output = Path(directory)
            output.mkdir(parents=True, exist_ok=True)
            for name, route, width in [("writing-desktop", "/writing/", 1440), ("writing-mobile", "/writing/", 390), ("reader-desktop", "/writing/clear-thinking/", 1440)]:
                self.page.set_viewport_size({"width": width, "height": 1000})
                self.page.goto(self.url + route)
                self.page.screenshot(path=str(output / f"{name}.png"), full_page=True)


if __name__ == "__main__":
    unittest.main()
