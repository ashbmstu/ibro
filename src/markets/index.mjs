const encoded = query => encodeURIComponent(query)

export const markets = {
  ozon: {
    hosts: ['ozon.ru', 'ozon.com'],
    search: q => 'https://www.ozon.ru/search/?text=' + encoded(q),
    link: 'a[href*="/product/"]',
    card: '[data-widget="searchResultsV2"] [data-index], [data-widget="tileGridDesktop"] [data-index]',
    title: '[data-widget="webProductHeading"] h1, [class*="tsBody500Medium"], [class*="tsBody400Small"]',
    price: '[data-widget="webPrice"] [class*="tsHeadline"], [class*="tsHeadline"]',
    specs: '[data-widget="webCharacteristics"] dl',
    seller: '[data-widget="webCurrentSeller"]',
    delivery: '[data-widget="webDelivery"]'
  },
  wb: {
    hosts: ['wildberries.ru', 'wildberries.by'],
    search: q => 'https://www.wildberries.ru/catalog/0/search.aspx?search=' + encoded(q),
    link: 'a[href*="/catalog/"][href*="/detail.aspx"]',
    card: 'article.product-card, [data-nm-id]',
    title: '.product-card__name, .product-page__title',
    price: 'span[class*="mainPriceWrapper"] ins, .price__lower-price, .price-block__final-price',
    specs: '.product-params__table tr',
    seller: '.seller-info__name, .seller-info__title',
    delivery: '.product-card__delivery, .delivery-info',
    variants: '.sizes-list__button, .colors-list__item'
  },
  aliexpress: {
    hosts: ['aliexpress.ru', 'aliexpress.com'],
    search: q => 'https://aliexpress.ru/wholesale?SearchText=' + encoded(q),
    link: 'a[href*="/item/"]',
    card: '[class*="universalSnippetLink"], [class*="ProductSnippet"], [class*="product-card"], [class*="search-item-card"]',
    title: '[data-type="UniversalSnippet"] [data-type="PartWrap-Text"][title], [class*="ProductSnippet"][class*="title"], [class*="product-title"], [class*="ProductTitle"]',
    productPrice: '[data-testid="HazeProductPrice"] [class*="__priceMain__"], [class*="HazeStickyOfferPrice__price__"]',
    price: '[class*="Price"][class*="current"], [class*="price-default"], [class*="Price"][class*="price"]',
    specs: '[class*="Specification"] li',
    seller: '[class*="StoreInfo"] a, [class*="store-name"]',
    delivery: '[class*="DeliveryInfo"]',
    variants: '[class*="Sku"] button'
  },
  yandex: {
    hosts: ['market.yandex.ru'],
    search: q => 'https://market.yandex.ru/search?text=' + encoded(q),
    link: 'a[href*="/product--"], a[href*="/card/"]',
    card: '[data-auto="searchOrganic"], [data-zone-name="snippet-card"], article',
    title: '[data-auto="snippet-title"], [data-auto="product-title"]',
    price: '[data-auto="snippet-price-current"], [data-auto="price-value"], [data-auto="price"]',
    seller: '[data-auto="seller-name"]',
    delivery: '[data-auto="delivery"]',
    variants: '[data-auto="sku-selector"] button'
  },
  dns: {
    hosts: ['dns-shop.ru'],
    search: q => 'https://www.dns-shop.ru/search/?q=' + encoded(q),
    link: 'a[href*="/product/"]',
    card: '.catalog-product',
    title: '.catalog-product__name, .product-card-top__title',
    price: '.product-buy__price',
    specs: '.product-characteristics__spec, .product-characteristics__spec-value-row',
    delivery: '.order-avail-wrap, .product-buy__availability',
    variants: '.product-card-top__variants a'
  },
  citilink: {
    hosts: ['citilink.ru'],
    search: q => 'https://www.citilink.ru/search/?text=' + encoded(q),
    link: 'a[href*="/product/"]',
    card: '[data-meta-name="ProductVerticalSnippet"], [data-meta-name="ProductHorizontalSnippet"], .ProductCardVertical, .ProductCardHorizontal',
    title: '[data-meta-name="Snippet__title"], .ProductCardVertical__name, .ProductCardHorizontal__title',
    price: '[data-meta-price], [data-meta-name="PriceBlock__price"], .ProductCardVerticalPrice__price-current',
    specs: '[data-meta-name="ProductSpecs"] li',
    delivery: '[data-meta-name="DeliveryInfo"]'
  },
  avito: {
    hosts: ['avito.ru'],
    search: q => 'https://www.avito.ru/rossiya?q=' + encoded(q),
    link: 'a[data-marker="item-title"], a[itemprop="url"]',
    card: '[data-marker="item"]',
    title: '[data-marker="item-title"], [data-marker="item-view/title-info"]',
    price: '[data-marker="item-price"], [data-marker="item-view/item-price"]',
    specs: '[data-marker="item-view/item-params"] li',
    seller: '[data-marker="seller-info/name"], [data-marker="item-view/seller-info"]',
    location: '[data-marker="item-address"], [data-marker="item-view/item-address"]',
    delivery: '[data-marker="item-delivery"]'
  }
}

export function matchesHost(host, domains) {
  return domains.some(domain => host === domain || host.endsWith('.' + domain))
}

export function marketOf(url) {
  const host = new URL(url).hostname
  return Object.keys(markets).find(id => matchesHost(host, markets[id].hosts)) ?? null
}
