const FACTORY_PATTERN = /(?:有限公司|有限责任公司|股份有限公司|工厂|加工厂|制造厂|厂|商行|公司|company|factory)/i;
const PRICE_PATTERN = /(?:¥|￥)\s*\d[\d,.]*(?:\s*[-~至]\s*(?:¥|￥)?\s*\d[\d,.]*)?|\d[\d,.]*\s*元(?:\s*起)?/i;

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !/^https?:\/\/(?:[^/]+\.)?1688\.com\//i.test(tab.url || "")) {
    await showPageMessage(tab.id, "Please open a product or search page on 1688.com first.");
    return;
  }

  try {
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#ff6a00" });
    await chrome.action.setBadgeText({ tabId: tab.id, text: "…" });

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: collectProducts,
      args: [FACTORY_PATTERN.source, PRICE_PATTERN.source]
    });

    if (!result || !result.products?.length) {
      throw new Error("No products were found on this page.");
    }

    const html = createReport(result);
    const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
    const date = new Date().toISOString().slice(0, 10);
    const name = safeFilename(result.pageTitle || "products");

    await chrome.downloads.download({
      url,
      filename: `1688-export-${date}-${name}.html`,
      saveAs: false
    });

    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#15803d" });
    await chrome.action.setBadgeText({ tabId: tab.id, text: "✓" });
    setTimeout(() => chrome.action.setBadgeText({ tabId: tab.id, text: "" }), 2500);
  } catch (error) {
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#b91c1c" });
    await chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    await showPageMessage(tab.id, `1688 export failed: ${error.message}`);
  }
});

async function showPageMessage(tabId, message) {
  if (!tabId) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (text) => window.alert(text),
      args: [message]
    });
  } catch {
    // Chrome internal pages cannot receive injected scripts.
  }
}

function safeFilename(value) {
  return value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 60)
    .replace(/^-|-$/g, "") || "products";
}

function createReport(data) {
  const escape = (value) => String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

  const cards = data.products.map((product) => {
    const photos = product.images.length
      ? product.images.map((src) => `<img src="${escape(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join("")
      : '<div class="no-photo">No photo found</div>';

    return `<article class="product">
      <div class="photos">${photos}</div>
      <div class="details">
        <h2>${escape(product.title || "Unnamed product")}</h2>
        <dl>
          <div><dt>Price</dt><dd>${escape(product.price || "Not found")}</dd></div>
          <div><dt>Factory / supplier</dt><dd>${escape(product.factory || "Not found")}</dd></div>
        </dl>
        <a href="${escape(product.url)}">Open on 1688</a>
      </div>
    </article>`;
  }).join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>1688 product export</title>
  <style>
    *{box-sizing:border-box}body{margin:0;background:#f5f5f5;color:#222;font:15px/1.5 Arial,sans-serif}
    header{background:#ff6a00;color:#fff;padding:22px max(24px,calc((100% - 1100px)/2))}
    header h1{margin:0 0 5px;font-size:24px}header p{margin:2px 0;overflow-wrap:anywhere}
    main{max-width:1100px;margin:24px auto;padding:0 20px}.product{display:grid;grid-template-columns:minmax(260px,42%) 1fr;gap:24px;background:#fff;border-radius:10px;padding:18px;margin-bottom:18px;box-shadow:0 2px 10px #0001}
    .photos{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}.photos img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px;background:#eee}.no-photo{padding:50px 10px;text-align:center;background:#eee;color:#666}
    h2{margin:0 0 18px;font-size:20px}dl{margin:0 0 18px}dl div{margin-bottom:12px}dt{font-size:12px;text-transform:uppercase;color:#777;font-weight:bold}dd{margin:2px 0;font-size:18px}.details a{color:#d45500}
    footer{max-width:1100px;margin:15px auto 35px;padding:0 20px;color:#777}@media(max-width:700px){.product{grid-template-columns:1fr}}
  </style>
</head>
<body>
  <header>
    <h1>1688 product export</h1>
    <p>${escape(data.products.length)} product(s) · Exported ${escape(new Date(data.exportedAt).toLocaleString())}</p>
    <p>Source: ${escape(data.sourceUrl)}</p>
  </header>
  <main>${cards}</main>
  <footer>Product information is extracted from the visible 1688 page. Verify details with the supplier before ordering.</footer>
</body>
</html>`;
}

function collectProducts(factorySource, priceSource) {
  const factoryPattern = new RegExp(factorySource, "i");
  const pricePattern = new RegExp(priceSource, "i");
  const absoluteUrl = (value) => {
    if (!value || value.startsWith("data:") || value.startsWith("blob:")) return "";
    try {
      return new URL(value.startsWith("//") ? `https:${value}` : value, location.href).href;
    } catch {
      return "";
    }
  };
  const clean = (value) => (value || "").replace(/\s+/g, " ").trim();
  const text = (element) => clean(element?.innerText || element?.textContent);
  const visible = (element) => {
    if (!element) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && element.getBoundingClientRect().width > 0;
  };
  const firstText = (selectors, pattern, matchedOnly = true) => {
    for (const selector of selectors) {
      for (const element of document.querySelectorAll(selector)) {
        const value = text(element);
        if (visible(element) && value && (!pattern || pattern.test(value))) {
          const match = pattern?.exec(value);
          return clean(matchedOnly && match ? match[0] : value).slice(0, 300);
        }
      }
    }
    return "";
  };
  const imageUrl = (image) => absoluteUrl(
    image.currentSrc ||
    image.src ||
    image.getAttribute("data-src") ||
    image.getAttribute("data-lazy-src") ||
    image.getAttribute("data-original")
  );
  const usefulImage = (image) => {
    const src = imageUrl(image);
    if (!src || /(?:logo|avatar|icon|qrcode|qr-code|sprite)/i.test(src)) return false;
    const box = image.getBoundingClientRect();
    return Math.max(image.naturalWidth || 0, box.width) >= 150 &&
      Math.max(image.naturalHeight || 0, box.height) >= 120;
  };
  const unique = (values) => [...new Set(values.filter(Boolean))];

  const cardProducts = [];
  const seenUrls = new Set();
  const offerLinks = [...document.querySelectorAll('a[href*="/offer/"],a[href*="detail.1688.com/offer/"]')];

  for (const link of offerLinks) {
    const url = absoluteUrl(link.href);
    if (!url || seenUrls.has(url)) continue;

    let card = link;
    for (let depth = 0; depth < 7 && card.parentElement; depth += 1) {
      card = card.parentElement;
      const cardText = text(card);
      if (card.querySelector("img") && pricePattern.test(cardText) && cardText.length < 1500) break;
    }

    const cardText = text(card);
    const price = clean(cardText.match(pricePattern)?.[0]);
    const image = [...card.querySelectorAll("img")].find(usefulImage);
    if (!price && !image) continue;

    const title = clean(
      link.getAttribute("title") ||
      image?.getAttribute("alt") ||
      text(link) ||
      card.querySelector("[title]")?.getAttribute("title")
    ).slice(0, 300);
    const factoryElement = [...card.querySelectorAll("a,span,div")].find((element) => {
      const value = text(element);
      return value.length >= 3 && value.length <= 100 && factoryPattern.test(value);
    });

    seenUrls.add(url);
    cardProducts.push({
      title,
      price,
      factory: text(factoryElement).slice(0, 200),
      images: image ? [imageUrl(image)] : [],
      url
    });
    if (cardProducts.length >= 50) break;
  }

  let products = cardProducts;
  if (products.length === 0) {
    const meta = (selector) => clean(document.querySelector(selector)?.content);
    const title = firstText([
      "h1",
      "[class*='title'] h1",
      "[class*='title-text']",
      "[class*='offer-title']"
    ]) || meta('meta[property="og:title"]') || clean(document.title);
    const price = meta('meta[property="product:price:amount"]') || firstText([
      "[class*='price']",
      "[class*='Price']",
      "[data-testid*='price']"
    ], pricePattern) || clean(document.body.innerText.match(pricePattern)?.[0]);
    const factory = firstText([
      "a[href*='company']",
      "a[href*='winport']",
      "a[href*='factory']",
      "[class*='company']",
      "[class*='supplier']",
      "[class*='shop-name']",
      "[class*='factory']"
    ], factoryPattern, false);
    const ogImage = absoluteUrl(meta('meta[property="og:image"]'));
    const images = unique([
      ogImage,
      ...[...document.querySelectorAll("img")].filter(usefulImage).map(imageUrl)
    ]).slice(0, 12);

    products = [{ title, price, factory, images, url: location.href }];
  }

  return {
    pageTitle: clean(document.title),
    sourceUrl: location.href,
    exportedAt: new Date().toISOString(),
    products
  };
}
