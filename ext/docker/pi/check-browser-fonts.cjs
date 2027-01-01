// Check actual pixels. A fallback box can have the same width as an emoji.
module.exports = async function checkBrowserFonts(browser) {
  const page = await browser.newPage();
  try {
    const greenPixels = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 96;
      const ctx = canvas.getContext("2d");
      ctx.font = "64px sans-serif";
      ctx.fillText("🟢", 8, 72);
      const { data } = ctx.getImageData(0, 0, 96, 96);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        const green = data[i + 1];
        if (data[i + 3] > 128 && green > data[i] + 20 && green > data[i + 2] + 20) {
          count++;
        }
      }
      return count;
    });
    if (greenPixels < 500) {
      throw new Error(`Connected emoji rendered only ${greenPixels} green pixels`);
    }
  } finally {
    await page.close();
  }
};

if (require.main === module) {
  const { chromium } = require("playwright");
  (async () => {
    const browser = await chromium.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox"] });
    try {
      await module.exports(browser);
      const page = await browser.newPage();
      await page.setContent('<span id="cjk" lang="ja">日本語</span>');
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("DOM.enable");
      await cdp.send("CSS.enable");
      const { root } = await cdp.send("DOM.getDocument");
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#cjk" });
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      if (!fonts.some(font => /Noto.*CJK/i.test(font.familyName) && font.glyphCount >= 3)) {
        throw new Error("Chromium did not render Japanese glyphs with Noto CJK");
      }
    } finally {
      await browser.close();
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
