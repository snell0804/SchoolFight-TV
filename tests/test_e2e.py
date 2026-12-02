"""Playwright E2E test suite for SchoolFight-TV (game pure keybindings + SpriteForge Studio editor + cloud loader)."""
import functools
import http.server
import io
import json
import pathlib
import re
import tempfile
import threading
import unittest

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

REPO = pathlib.Path(__file__).resolve().parent.parent


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def make_sprite_sheet_png(path: pathlib.Path, cols: int, rows: int, cell_w: int = 100, cell_h: int = 85):
    """Generate a synthetic white-background cols×rows sprite sheet PNG for upload tests."""
    img = Image.new("RGBA", (cols * cell_w, rows * cell_h), (254, 254, 254, 255))
    draw = ImageDraw.Draw(img)
    for r in range(rows):
        for c in range(cols):
            x0, y0 = c * cell_w + 18, r * cell_h + 12
            draw.ellipse((x0, y0, x0 + cell_w - 36, y0 + cell_h - 20), fill=(60, 120, 230, 255))
    img.save(path)


class LargeBacklogHTTPServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128


class SchoolFightE2ETest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        handler = functools.partial(QuietHandler, directory=str(REPO))
        cls.srv = LargeBacklogHTTPServer(("127.0.0.1", 0), handler)
        cls.port = cls.srv.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.pw = sync_playwright().start()
        cls.tmp = tempfile.TemporaryDirectory()
        cls.sheet_5x2 = pathlib.Path(cls.tmp.name) / "test_5x2.png"
        make_sprite_sheet_png(cls.sheet_5x2, cols=5, rows=2)

    @classmethod
    def tearDownClass(cls):
        cls.pw.stop()
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.tmp.cleanup()

    def new_page(self, keep_assets=()):
        browser = self.pw.chromium.launch(
            args=["--disable-dev-shm-usage", "--disable-gpu", "--no-sandbox"]
        )
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, service_workers="block")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        tiny_buf = io.BytesIO()
        Image.new("RGBA", (50, 20), (0, 0, 0, 0)).save(tiny_buf, format="PNG")
        tiny_png = tiny_buf.getvalue()

        def handle_asset(route):
            if any(k in route.request.url for k in keep_assets):
                route.continue_()
            else:
                route.fulfill(status=200, content_type="image/png", body=tiny_png)

        page.route(re.compile(r"/assets/.*\.(webp|png)(\?.*)?$"), handle_asset)
        page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(status=200, content_type="text/css", body=""))
        page.route("https://fonts.gstatic.com/**", lambda route: route.fulfill(status=200, body=b""))
        return browser, page, errors

    def test_01_game_boot_pure_keybinds_and_editor_navigation(self):
        browser, page, errors = self.new_page()
        try:
            page.route("https://api.github.com/**", lambda route: route.fulfill(status=404, body="{}"))
            page.goto(f"{self.base_url}/index.html", wait_until="domcontentloaded")
            page.wait_for_selector("#btnGear")
            page.wait_for_selector("#btnAssetEditor")
            page.wait_for_selector("#gameCanvas")

            # Verify #btnGear opens pure keyboard key-binding panel and rebinds cleanly
            page.click("#btnGear")
            page.wait_for_selector("#keyBindingsGrid .gp-bind-card")
            self.assertGreaterEqual(page.locator("#keyBindingsGrid .gp-bind-card").count(), 5)
            first_btn = page.locator("#keyBindingsGrid .gp-bind-btn").first
            first_btn.click()
            page.keyboard.press("KeyF")
            self.assertIn("F", first_btn.inner_text())
            page.click("#btnResetConfig")
            self.assertNotIn("KeyF", first_btn.inner_text())

            # Navigate to SpriteForge Studio (editor.html) and back
            with page.expect_navigation(url="**/editor.html"):
                page.click("#btnAssetEditor")
            page.wait_for_selector("text=SpriteForge Studio")
            page.wait_for_selector("text=角色＆素材設定")
            with page.expect_navigation(url="**/index.html"):
                page.click("text=返回遊戲")
            page.wait_for_selector("#gameCanvas")
            self.assertEqual(errors, [])
        finally:
            browser.close()

    def test_02_spriteforge_upload_and_roundtrip_sheet_editor(self):
        browser, page, errors = self.new_page(keep_assets=("boy_idle_sheet.webp",))
        try:
            page.route("https://api.github.com/**", lambda route: route.fulfill(status=404, body="{}"))
            page.goto(f"{self.base_url}/editor.html", wait_until="domcontentloaded")
            page.wait_for_selector("text=遊戲角色動畫")

            # Select Hero 4 and upload a 5x2 sheet into first action -> normalized to 1280x512 (256x256 cell)
            page.get_by_text("班長小強", exact=False).first.click()
            first_upload = page.locator('label[title*="直接上傳 PNG"] input[type="file"]').first
            first_upload.set_input_files(str(self.sheet_5x2))
            page.wait_for_timeout(700)

            db_info = page.evaluate("""async () => {
                const db = await new Promise((r, j) => {
                    const q = indexedDB.open('SchoolFightCustomSpritesDB_v1');
                    q.onsuccess = () => r(q.result); q.onerror = j;
                });
                const rec = await new Promise((r, j) => {
                    const q = db.transaction('sheets').objectStore('sheets').get('boy_idle');
                    q.onsuccess = () => r(q.result); q.onerror = j;
                });
                const img = new Image();
                await new Promise(r => { img.onload = r; img.src = rec.dataUrl; });
                return { cols: rec.cols, rows: rec.rows, fc: rec.frameCount, w: img.width, h: img.height };
            }""")
            self.assertEqual(db_info, {"cols": 5, "rows": 2, "fc": 10, "w": 1280, "h": 512})

            # Round-trip into Sprite Sheet 排版 and save back
            page.get_by_role("button", name="載入排版精修").first.click()
            save_back = page.get_by_role("button", name="存回「待機動畫 (Idle)」")
            save_back.wait_for(state="visible")
            save_back.click()
            page.wait_for_timeout(500)
            self.assertEqual(errors, [])
        finally:
            browser.close()

    def test_03_editor_combat_params_condition_validation_and_tabs(self):
        browser, page, errors = self.new_page()
        try:
            page.route("https://api.github.com/**", lambda route: route.fulfill(status=404, body="{}"))
            page.goto(f"{self.base_url}/editor.html", wait_until="domcontentloaded")
            page.wait_for_selector("text=遊戲角色動畫")

            # Condition expression validation
            cond = page.locator('input[placeholder*="AI 條件式"]').first
            cond.fill("alert(1)")
            page.wait_for_selector("text=語法錯誤")
            cond.fill("hp < 30 && state === 'hurt'")
            page.wait_for_timeout(150)
            self.assertEqual(page.locator("text=語法錯誤").count(), 0)

            # Backgrounds & Items categories + Top Studio tabs
            page.get_by_role("button", name=re.compile("關卡背景")).click()
            page.wait_for_selector("text=關卡全景背景管理")
            page.get_by_role("button", name=re.compile("補給道具")).click()
            page.wait_for_selector("text=補給道具與破壞物件管理")

            for tab_name in ["Sprite Sheet 排版", "單幀精確對齊", "動畫／GIF 轉表", "AI 角色生成", "AI 補幀擴展", "雲端資料庫"]:
                page.get_by_role("button", name=tab_name).click()
                page.wait_for_timeout(150)

            self.assertEqual(errors, [])
        finally:
            browser.close()

    def test_04_cloud_manifest_loader_cache_and_condition_triggers(self):
        browser, page, errors = self.new_page(keep_assets=("enemy_slime_angry_sheet.webp",))
        try:
            manifest = {
                "version": 1,
                "characters": [{
                    "id": "slime",
                    "name": "測試史萊姆",
                    "actions": [{
                        "id": "rage_hurt",
                        "label": "低血量暴怒",
                        "sheetKey": "custom_slime_rage_hurt",
                        "png": "assets/enemy_slime_angry_sheet.webp",
                        "webp": "assets/enemy_slime_angry_sheet.webp",
                        "cols": 5, "rows": 2, "frames": 10, "fps": 14, "loop": False,
                        "trigger": "on_hurt",
                        "condition": "hp < 30 && state === 'hurt'",
                        "priority": 10,
                        "updatedAt": "2026-11-25T19:00:00Z",
                    }],
                }],
                "backgrounds": [],
                "items": [],
            }
            page.route(
                re.compile(r"cloud_manifest\.json"),
                lambda route: route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps(manifest),
                ),
            )
            page.goto(f"{self.base_url}/index.html", wait_until="domcontentloaded")
            res = page.evaluate("""async () => {
                let cached = false;
                for (let i = 0; i < 40 && !cached; i++) {
                    try {
                        const db = await new Promise((r, j) => {
                            const q = indexedDB.open('SchoolFightCloudCacheDB_v1', 1);
                            q.onupgradeneeded = () => {
                                if (!q.result.objectStoreNames.contains('blobs')) q.result.createObjectStore('blobs', { keyPath: 'key' });
                            };
                            q.onsuccess = () => r(q.result); q.onerror = j;
                        });
                        cached = await new Promise((r) => {
                            const q = db.transaction('blobs').objectStore('blobs').get('sheet:custom_slime_rage_hurt');
                            q.onsuccess = () => r(!!q.result); q.onerror = () => r(false);
                        });
                        db.close();
                    } catch {}
                    if (!cached) await new Promise((r) => setTimeout(r, 150));
                }
                const bank = {
                    sheets: { custom_slime_rage_hurt: { frameCount: 10 } },
                    customActionsByChar: {
                        slime: [{ sheetKey: 'custom_slime_rage_hurt', trigger: 'on_hurt', condition: "hp < 30 && state === 'hurt'" }],
                    },
                };
                return {
                    cached,
                    highHp: !!window.CloudManifestLoader.pickCustomAction({ type: 'slime', hp: 80, maxHp: 100, state: 'hurt' }, bank),
                    lowHp: window.CloudManifestLoader.pickCustomAction({ type: 'slime', hp: 20, maxHp: 100, state: 'hurt' }, bank)?.sheetKey || null,
                    wrongState: !!window.CloudManifestLoader.pickCustomAction({ type: 'slime', hp: 20, maxHp: 100, state: 'approach' }, bank),
                };
            }""")
            self.assertTrue(res["cached"])
            self.assertFalse(res["highHp"])
            self.assertEqual(res["lowHp"], "custom_slime_rage_hurt")
            self.assertFalse(res["wrongState"])
            self.assertEqual(errors, [])
        finally:
            browser.close()

    def test_05_custom_and_new_actions_keybindings_end_to_end(self):
        browser, page, errors = self.new_page()
        try:
            page.route("https://api.github.com/**", lambda route: route.fulfill(status=404, body="{}"))
            page.goto(f"{self.base_url}/editor.html", wait_until="domcontentloaded")
            page.wait_for_selector("text=遊戲角色動畫")

            # 1. Add a newly created custom action on Hero 4 (班長小強)
            page.get_by_text("班長小強", exact=False).first.click()
            page.locator('input[placeholder*="無影旋風斬"]').fill("無影旋風斬")
            page.get_by_role("button", name="建立動作槽位").click()
            page.wait_for_selector("text=無影旋風斬")

            # 2. Also create a custom character (🌸 莉莉)
            page.get_by_role("button", name="新增自訂角色槽位").click()
            page.locator('input[placeholder*="hero_lily"]').fill("hero_lily")
            page.locator('input[placeholder*="莉莉"]').fill("🌸 莉莉")
            page.get_by_role("button", name="建立角色").click()
            page.wait_for_selector("text=🌸 莉莉")

            # 3. Return to index.html and open Keyboard Key-Binding Settings (#btnGear)
            with page.expect_navigation(url="**/index.html"):
                page.click("text=返回遊戲")
            page.wait_for_selector("#btnGear")
            page.click("#btnGear")

            # Verify both newly created hero action AND custom character actions appear in #customKeyBindingsGrid
            page.wait_for_selector("#customKeyBindingsGrid .gp-bind-card")
            custom_text = page.locator("#customKeyBindingsGrid").inner_text()
            self.assertIn("無影旋風斬", custom_text)
            self.assertIn("🌸 莉莉", custom_text)

            # Bind KeyR to 無影旋風斬
            slash_card = page.locator("#customKeyBindingsGrid .gp-bind-card").filter(has_text="無影旋風斬").first
            slash_btn = slash_card.locator(".gp-bind-btn")
            slash_btn.click()
            page.keyboard.press("KeyR")
            self.assertIn("R", slash_btn.inner_text())
            self.assertIn("無影旋風斬", page.locator("#controlsLegend").inner_text())

            # Close gear studio, open Gamepad panel (#btnGamepad), verify custom action is listed there too
            page.click("#btnCloseGear")
            page.click("#btnGamepad")
            self.assertIn("無影旋風斬", page.locator("#gpBindingsGrid").inner_text())
            page.click("#btnCloseGamepad")

            # Enter Training Mode as 班長小強 and trigger KeyR!
            page.click("#btnTraining")
            page.click('[data-tr-hero="aqiang_boy"]')
            page.click("#gameCanvas")
            page.keyboard.press("KeyR")
            page.wait_for_timeout(120)
            self.assertEqual(errors, [])
        finally:
            browser.close()

    def test_06_character_size_calibrator_stabilize_and_save(self):
        browser, page, errors = self.new_page()
        try:
            page.route("https://api.github.com/**", lambda route: route.fulfill(status=404, body="{}"))

            # Build synthetic 1280x512 sheets: Idle has 180px height at Y=228; Walk has 126px height floating at Y=198
            def make_calibrated_test_png(body_h: int, foot_y: int) -> bytes:
                im = Image.new("RGBA", (1280, 512), (0, 0, 0, 0))
                dr = ImageDraw.Draw(im)
                top_y = foot_y - body_h
                for idx in range(10):
                    cx = (idx % 5) * 256 + 128
                    ry = (idx // 5) * 256
                    dr.rectangle((cx - 32, ry + top_y, cx + 31, ry + foot_y - 1), fill=(40, 180, 245, 255))
                buf = io.BytesIO()
                im.save(buf, format="PNG")
                return buf.getvalue()

            idle_bytes = make_calibrated_test_png(180, 228)
            walk_bytes = make_calibrated_test_png(126, 198)

            page.route(
                re.compile(r"boy_idle_sheet\.webp"),
                lambda route: route.fulfill(status=200, content_type="image/png", body=idle_bytes),
            )
            page.route(
                re.compile(r"boy_walk_sheet\.webp"),
                lambda route: route.fulfill(status=200, content_type="image/png", body=walk_bytes),
            )

            page.goto(f"{self.base_url}/editor.html", wait_until="domcontentloaded")
            page.wait_for_selector("text=遊戲角色動畫")
            page.get_by_text("班長小強", exact=False).first.click()
            page.get_by_role("button", name="全動作大小比對＆穩定").click()

            page.wait_for_selector("text=同一角色全動作大小比對")
            page.wait_for_timeout(600)

            # Auto-stabilize all actions and save to LocalSpriteDB
            page.get_by_role("button", name="一鍵穩定全動作大小＋腳底").click()
            page.wait_for_timeout(200)
            page.get_by_role("button", name=re.compile("套用並儲存至本機遊戲")).click()
            page.wait_for_timeout(800)

            result = page.evaluate("""async () => {
                const db = await new Promise((r, j) => {
                    const q = indexedDB.open('SchoolFightCustomSpritesDB_v1');
                    q.onsuccess = () => r(q.result); q.onerror = j;
                });
                const getRec = (k) => new Promise((r) => {
                    const q = db.transaction('sheets').objectStore('sheets').get(k);
                    q.onsuccess = () => r(q.result || null);
                    q.onerror = () => r(null);
                });
                const walkRec = await getRec('boy_walk');
                const rawBase = await getRec('raw_base:boy_walk');
                db.close();
                if (!walkRec) return null;
                const img = new Image();
                await new Promise((r) => { img.onload = r; img.src = walkRec.dataUrl; });
                const c = document.createElement('canvas');
                c.width = 256; c.height = 256;
                const ctx = c.getContext('2d');
                ctx.drawImage(img, 0, 0, 256, 256, 0, 0, 256, 256);
                const d = ctx.getImageData(0, 0, 256, 256).data;
                let minY = 256, maxY = -1;
                for (let y = 0; y < 256; y++) {
                    for (let x = 0; x < 256; x++) {
                        if (d[(y * 256 + x) * 4 + 3] > 24) {
                            if (y < minY) minY = y;
                            if (y > maxY) maxY = y;
                        }
                    }
                }
                return {
                    w: img.width,
                    h: img.height,
                    hasRawBase: Boolean(rawBase),
                    calibratedHeight: maxY - minY + 1,
                    calibratedFootY: maxY + 1,
                };
            }""")
            self.assertIsNotNone(result)
            self.assertEqual(result["w"], 1280)
            self.assertEqual(result["h"], 512)
            self.assertTrue(result["hasRawBase"])
            self.assertAlmostEqual(result["calibratedHeight"], 180, delta=3)
            self.assertAlmostEqual(result["calibratedFootY"], 228, delta=2)
            self.assertEqual(errors, [])
        finally:
            browser.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)

