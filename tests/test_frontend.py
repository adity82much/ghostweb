"""Browser regression checks. Run: python -m unittest discover -s tests -v

Install Playwright and its browser first:
  python -m pip install playwright
  python -m playwright install chromium
Set GHOSTWEB_BROWSER_CHANNEL=chrome to use an installed Chrome instead.
Set GHOSTWEB_SCREENSHOTS to a directory to save desktop/mobile previews.
"""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import threading
import unittest
import subprocess

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


class FrontendTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        subprocess.run(["node", "scripts/build-writing.mjs"], cwd=ROOT, check=True, capture_output=True, text=True)
        cls.server = ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT / "dist"))
        )
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}"
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(
            channel=os.environ.get("GHOSTWEB_BROWSER_CHANNEL") or None
        )

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def setUp(self):
        self.context = self.browser.new_context(
            viewport={"width": 1440, "height": 1000}, reduced_motion="reduce"
        )
        self.page = self.context.new_page()
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.goto(self.url, wait_until="networkidle")
        self.page.evaluate("document.fonts.ready")

    def tearDown(self):
        self.context.close()
        self.assertEqual(self.errors, [], "Unexpected JavaScript errors")

    def test_tabs_click_and_keyboard(self):
        for tab in self.page.locator(".tab").all():
            tab.click()
            expect(tab).to_have_attribute("aria-selected", "true")
            panel_id = tab.get_attribute("aria-controls")
            expect(self.page.locator(f"#{panel_id}")).to_be_visible()
            self.assertEqual(self.page.locator(".panel:visible").count(), 1)
        self.page.locator("#t-seo").press("Home")
        expect(self.page.locator("#t-li")).to_be_focused()
        self.page.locator("#t-li").press("ArrowLeft")
        expect(self.page.locator("#t-seo")).to_be_focused()
        self.page.locator("#t-seo").press("End")
        expect(self.page.locator("#t-seo")).to_have_attribute("aria-selected", "true")

    def test_name_propagates_to_all_previews(self):
        self.page.locator("#nameField").fill("Ada Lovelace")
        for target in ["liName", "mailFrom", "vName"]:
            expect(self.page.locator(f"#{target}")).to_have_text("Ada Lovelace")
        expect(self.page.locator("#liAvatar")).to_have_text("AL")
        expect(self.page.locator("#blogMeta")).to_contain_text("By Ada Lovelace")
        expect(self.page.locator("#artMeta")).to_contain_text("By Ada Lovelace")

    def test_seo_and_answer_preview(self):
        self.page.locator("#t-seo").click()
        self.page.locator("#kwInput").fill("standing desk")
        self.page.locator("#brandInput").fill("Acme")
        expect(self.page.locator("#serpTitle")).to_have_text("Standing Desk that lasts | Acme")
        expect(self.page.locator("#seoOutline")).to_contain_text("standing desk")
        self.page.locator("#viewAi").click()
        expect(self.page.locator("#viewAi")).to_have_attribute("aria-pressed", "true")
        expect(self.page.locator("#engineOut .answer")).to_contain_text("Acme")
        self.page.locator("#viewSearch").click()
        expect(self.page.locator("#engineOut .serp-title")).to_contain_text("Standing Desk")
        # User-provided values stay text, not executable markup.
        self.page.locator("#kwInput").fill('<img src=x onerror="alert(1)">')
        self.assertEqual(self.page.locator("#seoOutline img, #engineOut img").count(), 0)

    def test_tone_controls(self):
        for index, phrase in [(0, "prices"), (1, "reporting feature"), (2, "scoping calls")]:
            self.page.locator(f'[data-p="{index}"]').click()
            expect(self.page.locator("#voiceText")).to_contain_text(phrase)
        for index in range(3):
            slider = self.page.locator(f"#s{index}")
            slider.fill("2")
        expect(self.page.locator("#lab0")).to_have_text("Literary")
        expect(self.page.locator("#lab1")).to_have_text("Blunt")
        expect(self.page.locator("#lab2")).to_have_text("Full")
        expect(self.page.locator("#voiceCombo")).to_have_text("2 / 2 / 2")
        self.assertGreater(int(self.page.locator("#vWords").text_content()), 50)
        expect(self.page.locator("#vWords")).to_have_attribute("aria-label", "79")

    def test_restored_logo_and_consistent_typography(self):
        # The studio now matches Rare UI's actual font families; manuscripts
        # deliberately retain an editorial serif instead of the display face.
        self.assertIn("Cal Sans", self.page.locator("h1").evaluate("el => getComputedStyle(el).fontFamily"))
        self.assertIn("Inter", self.page.locator("body").evaluate("el => getComputedStyle(el).fontFamily"))
        for selector in [".draft-body", ".voice-text"]:
            self.assertIn("Source Serif 4", self.page.locator(selector).first.evaluate(
                "el => getComputedStyle(el).fontFamily"))
        mono = self.page.locator(".logo").first.evaluate("el => getComputedStyle(el).fontFamily")
        self.assertIn("Geist Mono", mono)
        for selector in [".btn", ".tab", ".faq-q", ".prompt-box textarea"]:
            self.assertIn("Open Runde", self.page.locator(selector).first.evaluate(
                "el => getComputedStyle(el).fontFamily"))
        self.assertTrue(self.page.evaluate('document.fonts.check("14px \\"Open Runde\\"")'))
        caret = self.page.locator(".logo .mk-caret").first
        self.assertEqual(caret.evaluate("el => getComputedStyle(el).animationName"), "none")
        self.page.emulate_media(reduced_motion="no-preference")
        self.assertEqual(caret.evaluate("el => getComputedStyle(el).animationName"), "blink")
        self.assertEqual(caret.evaluate("el => getComputedStyle(el).animationDuration"), "1.2s")

    def test_reading_index_navigation_and_keyboard(self):
        expect(self.page.locator("#readingIndex")).not_to_be_visible()
        self.page.locator('#navLinks [data-goto="quality"]').click()
        toggle = self.page.locator("#readingToggle")
        expect(toggle).to_be_visible()
        toggle.click()
        expect(toggle).to_have_attribute("aria-expanded", "true")
        chapters = self.page.locator("#readingChapters button")
        self.assertEqual(chapters.count(), 8)
        expect(self.page.locator('#readingChapters [data-goto="quality"]')).to_have_attribute(
            "aria-current", "location"
        )
        toggle.press("ArrowDown")
        expect(chapters.first).to_be_focused()
        chapters.first.press("End")
        expect(chapters.last).to_be_focused()
        chapters.last.press("Escape")
        expect(toggle).to_be_focused()
        expect(toggle).to_have_attribute("aria-expanded", "false")
        toggle.click()
        self.page.locator('#readingChapters [data-goto="pricing"]').click()
        expect(toggle).to_have_attribute("aria-expanded", "false")
        self.assertLess(abs(self.page.locator("#pricing").bounding_box()["y"] - 96), 3)
        self.page.locator("#fName").focus()
        expect(self.page.locator("#readingIndex")).not_to_be_visible()

    def test_process_player_manual_selection(self):
        self.page.locator("#process").scroll_into_view_if_needed()
        player = self.page.locator("#processPlayer")
        expect(player).to_have_attribute("data-playing", "false")
        buttons = self.page.locator(".process-seek")
        for i, name in enumerate(["Talk", "Sample", "Decide", "Work"]):
            buttons.nth(i).click()
            expect(buttons.nth(i)).to_have_attribute("aria-current", "step")
            expect(self.page.locator("#processPlayerLabel")).to_have_text(name)
            self.assertEqual(self.page.locator(".step.is-current").count(), 1)
            self.assertEqual(self.page.locator(".step:visible").count(), 4)
        buttons.last.press("Home")
        expect(buttons.first).to_be_focused()
        buttons.first.press("ArrowRight")
        expect(buttons.nth(1)).to_be_focused()
        expect(self.page.locator("#processPlayerLabel")).to_have_text("Sample")

    def test_process_player_play_pause_and_auto_advance(self):
        self.page.locator("#process").scroll_into_view_if_needed()
        control = self.page.locator("#processControl")
        control.click()
        expect(self.page.locator("#processPlayer")).to_have_attribute("data-playing", "true")
        expect(control).to_have_attribute("aria-label", "Pause process walkthrough")
        expect(self.page.locator("#processPlayerLabel")).to_have_text("Sample", timeout=6000)
        control.click()
        expect(self.page.locator("#processPlayer")).to_have_attribute("data-playing", "false")
        expect(control).to_have_attribute("aria-label", "Play process walkthrough")
        control.click()
        self.page.locator("#start").scroll_into_view_if_needed()
        expect(self.page.locator("#processPlayer")).to_have_attribute("data-playing", "false")
        self.page.locator("#process").scroll_into_view_if_needed()
        self.page.locator(".process-seek").last.click()
        control.click()
        expect(control).to_have_attribute("aria-label", "Replay process walkthrough", timeout=6000)
        control.click()
        expect(self.page.locator("#processPlayerLabel")).to_have_text("Talk")
        expect(self.page.locator("#processPlayer")).to_have_attribute("data-playing", "true")

    def test_rolling_counters_keep_accessible_values(self):
        for counter in self.page.locator(".score-top b").all():
            expect(counter).to_have_attribute("aria-label", counter.text_content())
            self.assertEqual(counter.inner_text(), counter.text_content())
            self.assertGreater(counter.locator(".rolling-digit").count(), 0)
        self.page.locator("#tone").scroll_into_view_if_needed()
        self.page.emulate_media(reduced_motion="no-preference")
        count = self.page.locator("#vWords")
        count.scroll_into_view_if_needed()
        expect(count).to_have_attribute("data-counter-visible", "true")
        self.page.locator("#s2").fill("2")
        expect(count).to_have_attribute("aria-label", count.text_content())
        self.page.locator("#s2").fill("0")
        expect(count).to_have_attribute("aria-label", count.text_content())
        expect(count.locator(".roll-down").first).to_be_attached()

    def test_faq_accessibility_and_keyboard(self):
        questions = self.page.locator(".faq-q")
        for question in questions.all():
            question.click()
            expect(question).to_have_attribute("aria-expanded", "true")
            answer = self.page.locator(f'#{question.get_attribute("aria-controls")}')
            expect(answer).to_have_attribute("aria-hidden", "false")
            self.assertGreater(answer.bounding_box()["height"], 30)
            question.click()
            expect(answer).to_have_attribute("aria-hidden", "true")
        questions.first.focus()
        questions.first.press("ArrowDown")
        expect(questions.nth(1)).to_be_focused()

    def test_faq_is_a_single_reply_thread(self):
        questions = self.page.locator(".faq-q")
        questions.first.click()
        questions.nth(1).click()
        expect(questions.first).to_have_attribute("aria-expanded", "false")
        self.assertEqual(self.page.locator('.faq-q[aria-expanded="true"]').count(), 1)
        questions.nth(1).press("End")
        expect(questions.last).to_be_focused()

    def test_playground_format_picker_keyboard_and_outside_click(self):
        trigger = self.page.locator("#formatTrigger")
        trigger.click()
        expect(self.page.locator('#formatOptions [data-format="LinkedIn post"]')).to_be_focused()
        self.page.keyboard.press("ArrowDown")
        self.page.keyboard.press("Enter")
        expect(self.page.locator("#formatLabel")).to_have_text("Blog")
        expect(trigger).to_be_focused()
        trigger.press("ArrowDown")
        self.page.keyboard.press("End")
        self.page.keyboard.press("Escape")
        expect(trigger).to_be_focused()
        expect(trigger).to_have_attribute("aria-expanded", "false")
        trigger.click()
        self.page.locator("#briefInput").click()
        expect(self.page.locator("#formatOptions")).to_be_hidden()

    def test_playground_brief_is_safe_local_and_transfers_without_overwrite(self):
        external = []
        self.page.on("request", lambda request: external.append(request.url)
                     if not request.url.startswith(self.url) else None)
        self.page.locator("#fMsg").fill("Keep my own notes.")
        self.page.locator("#briefInput").fill('<img src=x onerror="alert(1)">')
        self.page.locator("#briefSend").click()
        expect(self.page.locator("#briefResponse")).to_have_attribute("aria-busy", "false")
        expect(self.page.locator("#briefResponse")).to_contain_text('<img src=x onerror="alert(1)">')
        self.assertEqual(self.page.locator("#briefResponse img").count(), 0)
        self.page.locator("#useBrief").click()
        self.assertIn("Keep my own notes.", self.page.locator("#fMsg").input_value())
        self.assertIn("YOUR LINKEDIN POST BRIEF", self.page.locator("#fMsg").input_value())
        expect(self.page.locator('#pickWrap input[value="LinkedIn"]')).to_be_checked()
        expect(self.page.locator("#fMsg")).to_be_focused()
        self.assertEqual(external, [], "The demo must not call an AI or external API")

    def test_playground_suggestions_and_checklist(self):
        self.page.locator("[data-prompt]").first.click()
        expect(self.page.locator("#briefInput")).to_be_focused()
        expect(self.page.locator("#briefSend")).to_be_enabled()
        self.page.locator("#briefInput").press("Enter")
        expect(self.page.locator("#briefResponse")).to_contain_text("raising our prices")
        self.page.locator("#replayBrief").click()
        expect(self.page.locator("#briefResponse")).to_have_attribute("aria-busy", "false")
        for name in ["One reader in mind", "One thing worth saying", "A little of your own experience"]:
            task = self.page.get_by_role("checkbox", name=name)
            task.click()
            expect(task).to_have_attribute("aria-checked", "true")
        expect(self.page.locator("#taskCount")).to_have_text("3 / 3")
        expect(self.page.locator("#taskHint")).to_contain_text("ingredients")
        self.page.locator(".lab-task").first.press("Space")
        expect(self.page.locator("#taskCount")).to_have_text("2 / 3")

    def test_playground_streaming_stop_and_replay(self):
        self.page.emulate_media(reduced_motion="no-preference")
        self.page.locator("#briefInput").fill("A better way to scope a project")
        self.page.locator("#briefSend").click()
        expect(self.page.locator("#briefResponse")).to_have_attribute("aria-busy", "true")
        expect(self.page.locator(".stream-word").first).to_be_visible()
        self.page.locator("#briefStop").click()
        expect(self.page.locator("#briefResponse")).to_have_attribute("aria-busy", "false")
        snapshot = self.page.locator("#briefResponse").text_content()
        expect(self.page.locator("#briefStatus")).to_have_attribute("data-state", "stopped")
        self.page.locator("#replayBrief").click()
        expect(self.page.locator("#briefStatus")).to_have_attribute("data-state", "done", timeout=10000)
        self.assertGreater(len(self.page.locator("#briefResponse").text_content()), len(snapshot))

    def test_playground_copy_success_and_denied_permission(self):
        self.page.locator("#briefInput").fill("How we learned to say no")
        self.page.locator("#briefSend").click()
        self.page.evaluate('''Object.defineProperty(navigator, "clipboard", {
            configurable: true, value: {writeText: async text => { window.copiedBrief = text; }}
        })''')
        self.page.locator("#copyBrief").click()
        expect(self.page.locator("#copyBrief")).to_have_text("Copied ✓")
        self.assertEqual(self.page.evaluate("window.copiedBrief"),
                         self.page.locator("#briefResponse").text_content())
        self.page.evaluate('''Object.defineProperty(navigator, "clipboard", {
            configurable: true, value: {writeText: async () => { throw new Error("Denied"); }}
        })''')
        self.page.locator("#copyBrief").click()
        expect(self.page.locator("#copyBrief")).to_have_text("Select text to copy")
        self.assertEqual(self.page.evaluate("window.getSelection().toString()"),
                         self.page.locator("#briefResponse").text_content())

    def test_playground_formats_mobile_layout_and_screenshots(self):
        directory = os.environ.get("GHOSTWEB_SCREENSHOTS")
        for theme in ["light", "dark"]:
            self.page.emulate_media(color_scheme=theme)
            for width in [320, 390, 768, 1440]:
                self.page.set_viewport_size({"width": width, "height": 1000})
                self.page.locator("#formatTrigger").click()
                self.page.locator('#formatOptions [data-format="Blog"]').click()
                self.page.locator("#briefInput").fill("Building a better brief")
                self.page.locator("#briefSend").click()
                expect(self.page.locator("#briefResponse")).to_contain_text("YOUR BLOG BRIEF")
                for selector in [".lab-workspace", ".prompt-box", ".faq"]:
                    box = self.page.locator(selector).bounding_box()
                    self.assertGreaterEqual(box["x"], 0)
                    self.assertLessEqual(box["x"] + box["width"], width)
                self.page.locator("#formatTrigger").click()
                box = self.page.locator("#formatOptions").bounding_box()
                self.assertGreaterEqual(box["x"], 0)
                self.assertLessEqual(box["x"] + box["width"], width)
                self.page.keyboard.press("Escape")
                if directory and width in [390, 1440]:
                    output = Path(directory)
                    output.mkdir(parents=True, exist_ok=True)
                    self.page.locator(".studio-lab").screenshot(path=str(output / f"playground-{theme}-{width}.png"))
                    self.page.locator(".faq-q").nth(1).click()
                    self.page.locator("#faq").screenshot(path=str(output / f"faq-{theme}-{width}.png"))
        self.page.locator("#formatTrigger").click()
        self.page.locator('#formatOptions [data-format="Newsletter"]').click()
        self.page.locator("#briefSend").click()
        expect(self.page.locator("#briefResponse")).to_contain_text("YOUR NEWSLETTER BRIEF")

    def test_form_existing_validation_and_confirmation(self):
        self.page.locator("#sendBtn").click()
        for error in ["eName", "eEmail", "ePick"]:
            expect(self.page.locator(f"#{error}")).to_be_visible()
        self.page.locator("#fName").fill("Ada Lovelace")
        self.page.locator("#fEmail").fill("ada@example.com")
        self.page.locator('#pickWrap label').first.click()
        self.page.locator("#fMsg").fill("A short writing sample.")
        expect(self.page.locator("#msgCount")).to_have_text("4 words")
        self.page.locator("#sendBtn").click()
        expect(self.page.locator("#sentMsg")).to_contain_text("Thanks Ada.")
        expect(self.page.locator("#sendBtn")).to_have_text("Sent")

    def test_mobile_menu(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        burger = self.page.locator("#burger")
        burger.click()
        expect(self.page.locator("#mobileMenu")).to_be_visible()
        burger.press("Escape")
        expect(burger).to_have_attribute("aria-expanded", "false")
        expect(burger).to_be_focused()
        burger.click()
        self.page.locator('#mobileMenu [data-goto="pricing"]').click()
        expect(burger).to_have_attribute("aria-expanded", "false")
        self.assertLess(abs(self.page.locator("#pricing").bounding_box()["y"] - 96), 3)
        burger.click()
        self.page.set_viewport_size({"width": 1440, "height": 1000})
        expect(self.page.locator("#mobileMenu")).not_to_be_visible()

    def test_reading_room_cards_and_navigation(self):
        self.page.locator('#navLinks [data-goto="writing"]').click()
        expect(self.page.locator("#writingTitle")).to_be_visible()
        self.assertEqual(self.page.locator('#writing [data-format="blog"] .writing-card-title').count(), 3)
        self.assertEqual(self.page.locator('#writing [data-writing-card]').count(), 3)
        self.assertEqual(self.page.locator('#writing [data-state="placeholder"]').count(), 0)
        self.assertEqual(self.page.locator('#writing [data-state="placeholder"] a').count(), 0)
        self.page.locator('#writing [data-writing-filter="linkedin"]').click()
        self.assertEqual(self.page.locator('#writing [data-writing-card]:visible').count(), 0)
        expect(self.page.locator('#writing [data-writing-empty]')).to_be_visible()
        expect(self.page.locator('#writing [data-writing-filter="linkedin"]')).to_have_attribute("aria-pressed", "true")
        self.page.locator('#writing .writing-browse[href="/writing/"]').click()
        expect(self.page).to_have_url(self.url + "/writing/")
        expect(self.page.locator("h1")).to_contain_text("Words that found")

    def test_every_blog_is_accessible_from_the_homepage(self):
        slugs = [
            "how-a-ghostwriter-captures-your-voice-in-30-minutes",
            "how-to-build-a-brand-voice",
            "why-founders-sound-the-same-on-linkedin",
        ]
        for slug in slugs:
            with self.subTest(slug=slug):
                self.page.goto(self.url, wait_until="networkidle")
                self.page.locator('#writing [data-writing-filter="blog"]').click()
                self.assertEqual(self.page.locator('#writing [data-writing-card]:visible').count(), 3)
                link = self.page.locator(f'#writing a.writing-card-title[href="/writing/{slug}/"]')
                expect(link).to_be_visible()
                link.click()
                expect(self.page).to_have_url(self.url + f"/writing/{slug}/")
                expect(self.page.locator('.writing-prose')).to_be_visible()
        self.page.goto(self.url)
        self.page.locator('#writing a[href="/writing/?format=blog"]').click()
        expect(self.page).to_have_url(self.url + '/writing/?format=blog')
        expect(self.page.locator('[data-writing-filter="blog"]')).to_have_attribute('aria-pressed', 'true')
        self.assertEqual(self.page.locator('[data-writing-card]:visible').count(), 3)
        self.page.locator('[data-writing-filter="all"]').click()
        self.assertEqual(self.page.locator('[data-writing-card]:visible').count(), 3)
        self.assertEqual(self.page.locator('[data-state="placeholder"]').count(), 0)

    def test_sample_blog_has_three_images_and_600_to_1000_words(self):
        import re
        self.page.goto(self.url + "/writing/why-founders-sound-the-same-on-linkedin/", wait_until="networkidle")
        expect(self.page.locator('h1')).to_have_text("Why do all the founders sound the same on LinkedIn?")
        expect(self.page.locator('.writing-sample-note')).to_be_visible()
        self.assertEqual(self.page.locator('.writing-article img').count(), 3)
        self.assertEqual(self.page.locator('.writing-article figcaption').count(), 3)
        self.page.locator('.writing-article img').evaluate_all('images => images.forEach(image => { image.loading = "eager"; })')
        self.page.wait_for_function('Array.from(document.querySelectorAll(".writing-article img")).every(image => image.complete && image.naturalWidth > 0)')
        for image in self.page.locator('.writing-article img').all():
            self.assertTrue(image.get_attribute('alt'))
        words = re.findall(r"\b[\w]+(?:[’'-][\w]+)*\b", self.page.locator('.writing-prose').inner_text())
        self.assertGreaterEqual(len(words), 600)
        self.assertLessEqual(len(words), 1000)
        expect(self.page.locator('meta[name="robots"]')).to_have_attribute('content', 'noindex, follow')
        for width in [320, 390, 768, 1440]:
            self.page.set_viewport_size({"width": width, "height": 1000})
            self.page.evaluate('window.scrollTo(0, 0)')
            self.assertFalse(self.page.evaluate('document.documentElement.scrollWidth > innerWidth'))
            heading = self.page.locator('.writing-article-heading').bounding_box()
            cover = self.page.locator('.writing-hero-image').bounding_box()
            notice = self.page.locator('.writing-sample-note').bounding_box()
            self.assertAlmostEqual(heading['x'], cover['x'], delta=1)
            self.assertAlmostEqual(heading['width'], cover['width'], delta=1)
            self.assertGreaterEqual(notice['y'], cover['y'] + cover['height'])
            if width == 390:
                image = self.page.locator('.writing-hero-image img').bounding_box()
                self.assertLess(image['y'] + image['height'], 844, 'Mobile hero image should fit in the first screen')
        directory = os.environ.get("GHOSTWEB_SCREENSHOTS")
        if directory:
            output = Path(directory)
            output.mkdir(parents=True, exist_ok=True)
            for label, width in [("sample-blog-desktop", 1440), ("sample-blog-mobile", 390)]:
                self.page.set_viewport_size({"width": width, "height": 1000})
                self.page.screenshot(path=str(output / f"{label}.png"), full_page=True)

    def test_section_rail_and_skip_link(self):
        rail_button = self.page.locator('#sectionRail [data-goto="quality"]')
        rail_button.click()
        expect(rail_button).to_have_attribute("aria-current", "location")
        expect(self.page.locator('#navLinks [data-goto="quality"]')).to_have_attribute(
            "aria-current", "location"
        )
        self.page.locator(".skip").focus()
        self.page.locator(".skip").press("Enter")
        expect(self.page.locator("#main")).to_be_focused()

    def test_published_studio_guides_and_cross_links(self):
        guides = [
            ("how-a-ghostwriter-captures-your-voice-in-30-minutes", "How a Ghostwriter Captures Your Voice in One 30-Minute Call"),
            ("how-to-build-a-brand-voice", "How to Build a Brand Voice for Your Business or Product"),
        ]
        for slug, title in guides:
            with self.subTest(slug=slug):
                self.page.goto(self.url + f"/writing/{slug}/", wait_until="networkidle")
                expect(self.page.locator('h1')).to_have_text(title)
                expect(self.page.locator('meta[name="robots"]')).to_have_attribute('content', 'index, follow')
                self.assertEqual(self.page.locator('.writing-sample-note').count(), 0)
                self.assertEqual(self.page.locator('.writing-article img').count(), 3)
                self.assertEqual(self.page.locator('.writing-article figcaption').count(), 3)
                self.page.locator('.writing-article img').evaluate_all('images => images.forEach(image => { image.loading = "eager"; })')
                self.page.wait_for_function('Array.from(document.querySelectorAll(".writing-article img")).every(image => image.complete && image.naturalWidth > 0)')
                for width in [320, 390, 768, 1440]:
                    self.page.set_viewport_size({"width": width, "height": 1000})
                    self.page.evaluate('window.scrollTo(0,0)')
                    self.assertFalse(self.page.evaluate('document.documentElement.scrollWidth > innerWidth'))
                    heading = self.page.locator('.writing-article-heading').bounding_box()
                    cover = self.page.locator('.writing-hero-image').bounding_box()
                    self.assertAlmostEqual(heading['x'], cover['x'], delta=1)
                    self.assertAlmostEqual(heading['width'], cover['width'], delta=1)
                other = next(s for s, _ in guides if s != slug)
                self.page.locator(f'.writing-prose a[href="/writing/{other}/"]').click()
                expect(self.page).to_have_url(self.url + f"/writing/{other}/")

    def test_responsive_layout_and_previews(self):
        for width in [320, 360, 390, 620, 768, 900, 1024, 1280, 1440, 1920]:
            with self.subTest(width=width):
                self.page.set_viewport_size({"width": width, "height": 1000})
                self.page.evaluate("window.scrollTo(0, 0)")
                overflow = self.page.evaluate(
                    "document.documentElement.scrollWidth > window.innerWidth"
                )
                self.assertFalse(overflow, f"Horizontal page overflow at {width}px")
                for selector in ["#heroTitle", ".draft", ".form-card", "#writing .writing-grid"]:
                    box = self.page.locator(selector).bounding_box()
                    self.assertGreaterEqual(box["x"], -2)
                    self.assertLessEqual(box["x"] + box["width"], width + 2)
        directory = os.environ.get("GHOSTWEB_SCREENSHOTS")
        if directory:
            output = Path(directory)
            output.mkdir(parents=True, exist_ok=True)
            for label, width in [("desktop", 1440), ("mobile", 390)]:
                self.page.set_viewport_size({"width": width, "height": 1000})
                self.page.evaluate("window.scrollTo(0, 0)")
                self.page.screenshot(path=str(output / f"{label}.png"), full_page=True)

    def test_no_javascript_content_is_readable(self):
        context = self.browser.new_context(java_script_enabled=False)
        try:
            page = context.new_page()
            page.goto(self.url)
            expect(page.locator("#servicesTitle")).to_be_visible()
            self.assertEqual(page.locator(".rv").first.evaluate(
                "el => getComputedStyle(el).opacity"
            ), "1")
        finally:
            context.close()

    def test_default_motion_finishes_typing(self):
        context = self.browser.new_context(reduced_motion="no-preference")
        try:
            page = context.new_page()
            page.goto(self.url)
            expect(page.locator("#typeTarget")).to_contain_text(
                "The price was never the problem.", timeout=20000
            )
            expect(page.locator("#draftWords")).to_have_text("31 words")
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main()
