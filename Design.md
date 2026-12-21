# Tiny Bakery POS — Design Specification

> Reference: [supplied design image](docs/design/reference.webp) (1672 × 941 px, approximately 16:9). The artwork displays Tiny Bakery POS v1.3. This document describes the visual design, not a verified implementation or business contract.

## 1. Design intent

Warm Modern Retail POS: combine the welcoming character of a bakery with a fast, practical point-of-sale workspace. Prioritize product recognition, cart visibility, accurate totals and a clear checkout action. Use warm neutrals, cinnamon accents, white surfaces, restrained shadows and realistic food photography. Avoid glassmorphism, excessive gradients, decorative animations and generic blue dashboard styling.

**Specification convention:** Observed = visible in reference; Recommended = implementation guidance inferred from the reference. All token values, font choices, breakpoints and interaction rules below are recommended approximations, not extracted source-design properties.

## 2. Visual anatomy (observed)

- Full-width mocha header with cupcake logo, product name, version, Cashier/Manager segmented selector and date/time.
- Left mocha navigation rail with white active pill, outline icons and a branded promotional panel near the bottom; bakery photography appears behind the lower navigation area.
- Central workspace: welcome banner with warm cream background and croissant photography on the right, category filters, search field, four-column product grid.
- Right white cart panel: title with item count, destructive clear action, product thumbnails, quantity steppers, line totals, promotion notice, subtotal, discount, net total and full-width checkout button.
- Reference menu: หน้าขาย (POS), สินค้า, สต็อกสินค้า, ประวัติการขาย, ยอดขายสะสม, จัดการโปรโมชั่น, ตั้งค่าร้าน.
- Reference filters: ทั้งหมด, ขนมปัง, เค้ก, คุกกี้, เครื่องดื่ม.

## 3. Layout and spacing

At the reference viewport, approximate bounds measured visually in normalized CSS pixels (assuming 1672 px viewport width): header height 82; sidebar width 263; main content from x=263 to x=1173; cart region from x=1173 to x=1672. These are proportional estimates, not mandatory fixed dimensions.

Recommended desktop layout:

```css
.pos-shell {
  min-height: 100dvh;
  display: grid;
  grid-template-columns: clamp(200px, 15.7vw, 264px) minmax(0, 1fr) clamp(340px, 29.5vw, 500px);
  grid-template-rows: 80px minmax(0, 1fr);
  gap: 0;
}
.pos-header { grid-column: 1 / -1; }
.product-workspace { min-width: 0; padding: 16px 24px; }
.product-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.cart-region { min-width: 0; padding: 16px 12px 16px 0; }
```

Use independent scroll regions for product catalog and cart items where viewport height permits. Keep cart totals and checkout accessible without overlapping content. At short heights, allow the cart summary or full panel to scroll rather than clipping controls. Banner height approximately 128px; product card image ratio approximately 4:3; cards around 208 × 280px at reference size. Use a 4px spacing base: 4, 8, 12, 16, 20, 24, 32, 40. Outer padding 16–24px, card padding 8–16px, internal gaps 8–12px.

## 4. Design tokens (recommended)

| Token | Value | Usage |
|---|---|---|
| primary | `#793E25` | Checkout, add button, selected filter, price emphasis |
| primary-hover | `#65321E` | Hover/pressed action |
| sidebar | `#694B3F` | Header and navigation |
| sidebar-text | `#FFF8F2` | Inactive navigation |
| background | `#F8F6F3` | Application canvas |
| surface | `#FFFFFF` | Cards, cart, inputs |
| surface-warm | `#F0E0D4` | Banner |
| text | `#30241F` | Primary text |
| text-muted | `#71665F` | Secondary text |
| border | `#E5DFD9` | Subtle dividers |
| success | `#28632D` | Available stock, discount |
| success-bg | `#E1EDDE` | Available stock label |
| warning | `#99500F` | Low stock |
| warning-bg | `#FFF1DF` | Low stock, promotion |
| danger | `#A32F35` | Destructive action, errors |
| danger-bg | `#FBE8E8` | Error surface |
| focus | `#793E25` | Focus outline on light surface |

```css
:root {
  --color-primary: #793e25;
  --color-primary-hover: #65321e;
  --color-sidebar: #694b3f;
  --color-background: #f8f6f3;
  --color-surface: #fff;
  --color-text: #30241f;
  --color-muted: #71665f;
  --color-border: #e5dfd9;
  --color-success: #28632d;
  --color-success-bg: #e1edde;
  --color-warning: #99500f;
  --color-warning-bg: #fff1df;
  --color-danger: #a32f35;
  --color-danger-bg: #fbe8e8;
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-pill: 999px;
  --shadow-card: 0 2px 8px rgb(48 36 31 / 5%);
  --font-sans: 'Noto Sans Thai', 'Noto Sans', system-ui, sans-serif;
}
```

## 5. Typography and iconography

Font identity cannot be determined reliably from the raster reference. Recommend Noto Sans Thai with Latin fallback; reuse an existing Thai-compatible project font if appropriate. Use tabular numerals for currency and quantities. Avoid fixed line heights that clip Thai tone marks.

| Role | Size / line-height | Weight |
|---|---|---|
| Brand / welcome heading | 28 / 40px | 700 |
| Cart title | 24 / 34px | 700 |
| Navigation / checkout | 18 / 28px | 600 |
| Product name | 18 / 26px | 600 |
| Product price | 20 / 28px | 700 |
| Body / search | 16 / 24px | 400–500 |
| Stock label | 14 / 22px | 600 |
| Net total | 30 / 40px | 700 |

Use consistent outline icons (e.g. existing icon library or Lucide), 20–24px, approximately 2px stroke. Use meaningful accessible labels for icon-only controls. The cupcake logo and food photos are distinct brand assets, not generic navigation icons.

## 6. Component specifications

| Component | Appearance and behavior |
|---|---|
| AppHeader | Mocha background, white branding, mode switch and date/time. Active mode white with dark text; inactive mode outlined. |
| SidebarNav | Vertical icon + label rows; active item white rounded surface and cinnamon text; current page exposed via aria-current. |
| WelcomeBanner | Cream surface, left-aligned heading and subtitle, right food image with fade; text remains readable without image. |
| CategoryFilter | Rounded pills, active cinnamon/white, inactive white/border; horizontal overflow on narrow screens. |
| ProductSearch | Search icon, placeholder ค้นหาสินค้า..., clear action when populated; visible focus. |
| ProductCard | White surface, subtle border/shadow, photo, name, price, stock label and add button; no nested interactive controls. |
| StockLabel | Green available, amber low, neutral/red unavailable; always include text, not color alone. |
| CartPanel | White rounded surface, header, independently scrollable lines, promotion and summary footer. |
| CartItem | Thumbnail, name, unit price, quantity stepper and right-aligned line total. |
| QuantityStepper | Minus/value/plus, bounded by authoritative available quantity; accessible names identify product. |
| PromotionNotice | Warm cream background, gift icon, promotion description and explicit applied/not-applied status. |
| CartSummary | Subtotal, discount, divider, emphasized net total; currency aligned right. |
| CheckoutButton | Full-width cinnamon button, white text/icon, minimum 56px height; pending and disabled states. |

Product imagery: use consistent framing, neutral warm background, object-fit contain for isolated products, stable aspect ratio, fallback placeholder and meaningful alt text where image conveys information. Decorative banner imagery uses empty alt text. Do not use the entire reference screenshot as a UI background.

## 7. Interaction and state requirements (recommended)

- Category selection and search update catalog without discarding cart. Preserve selection and keyboard focus when results change.
- Add increments the corresponding cart line; show feedback without blocking rapid input. Disable add when unavailable. Quantity changes and cart count update together.
- Clear cart is a destructive action; require confirmation when nonempty or provide a safe undo mechanism if supported by existing domain behavior.
- Checkout disabled for empty or invalid cart; show processing state and prevent duplicate submission. On failure retain cart and show actionable error. Do not show success before authoritative confirmation.
- Implement default, hover, focus-visible, pressed, disabled, loading and error states. Use restrained 120–180ms transitions and respect prefers-reduced-motion.
- Catalog states: loading skeleton, empty inventory, no search results, image failure, data-fetch failure and retry. Cart states: empty, populated, invalid stock, promotion applied, promotion ineligible, checkout pending and checkout failure.
- Cashier/Manager selector is presentation only; actual authorization must be enforced by the existing authentication and authorization layer. Never grant privileges by changing a UI toggle.

## 8. Responsive behavior (recommended, not visible in reference)

| Width | Layout |
|---|---|
| >= 1440px | Full sidebar, four-column catalog, persistent cart |
| 1200–1439px | Compact sidebar, three-column catalog, persistent cart |
| 1024–1199px | Icon rail, three-column catalog if space permits, compact cart |
| 768–1023px | Collapsible navigation, two or three catalog columns, cart drawer/panel |
| < 768px | Single workspace, two columns where cards remain readable, one column at very narrow widths, sticky cart summary opening accessible drawer |

Use content-based breakpoints if existing design system differs. No page-level horizontal overflow. Filters may scroll horizontally. Do not hide essential totals or checkout. Drawer must manage focus, Escape, background interaction and focus restoration. Ensure touch controls are at least 44 × 44 CSS px where practical (reference quantity/add controls may be smaller and should be improved).

## 9. Accessibility and localization

Target WCAG 2.2 AA: normal text contrast >= 4.5:1, large text >= 3:1, essential control boundaries/focus indicators >= 3:1. Validate actual rendered color combinations, including photo overlays and disabled states. Provide visible keyboard focus, logical tab order, semantic buttons/inputs, accessible cart status announcements and clear error text. Support 200% zoom and reflow at 320 CSS px. Use Thai-first labels and locale-aware currency/date formatting; keep currency precision and timezone aligned with existing domain rules. Do not infer calendar conventions from the screenshot alone.

## 10. Business-data boundary and reference inconsistency

The reference shows 3 distinct cart lines and 4 units: 2 × ฿45 + ฿85 + ฿40 = ฿215, then ฿40 discount and ฿175 net. These totals are arithmetically consistent. However, the promotion label ซื้อ 4 ชิ้น แถม 1 ชิ้น appears alongside only four displayed units; whether four paid units plus a fifth free unit are required is not established. Treat it as illustrative artwork, not an executable promotion rule. Distinguish line count from unit count explicitly. Stock thresholds, taxes, payment methods, role permissions and discount eligibility are not defined by the image. Do not hardcode example data or infer these rules. Use authoritative existing business logic and validate totals server-side where applicable.

## 11. Implementation guidance for coding agents

1. Inspect repository instructions, existing design tokens, components, routing, domain contracts and tests before editing.
2. Reuse the existing framework, icon library and UI primitives; no new dependency solely to reproduce this appearance.
3. Centralize theme tokens and extract reusable components only where justified. Keep business logic separate from presentation.
4. Implement shell, catalog and cart layout, then responsive and interaction states. Preserve existing API contracts, checkout behavior and authorization.
5. Apply the visual language to secondary pages without inventing new workflows from the navigation labels. Tables, forms and dialogs should share tokens and typography; their actual layouts require separate requirements.
6. Compare screenshots against the reference and verify accessibility, responsive behavior and existing regression tests.

## 12. Acceptance checklist

- [ ] At approximately 1672 × 941, the header/sidebar/catalog/cart hierarchy matches the reference; four product columns are visible when content permits.
- [ ] Warm palette, Thai typography, rounded cards and consistent product imagery are applied via reusable tokens.
- [ ] Checkout is the primary action; totals remain legible and reachable with long carts.
- [ ] Search, category, stock, quantity, empty/loading/error and checkout states are implemented without changing existing domain rules.
- [ ] Keyboard navigation, focus, contrast, touch targets and Thai text rendering pass checks.
- [ ] Layout works at 320, 768, 1024, 1280, 1440 and 1672 CSS px without unintended page overflow.
- [ ] No mock promotion logic, hardcoded example prices, privilege bypass or duplicate checkout submission is introduced.
- [ ] Visual regression screenshots and relevant lint/typecheck/test/build results are reviewed.

## 13. Verification and limitations

- VERIFIED: reference image available and dimensions inspected; visual hierarchy and displayed arithmetic reviewed.
- NOT RUN: application rendering, screenshot comparison, contrast audit, accessibility tests, repository tests and runtime behavior; this is a design document only.
- UNAVAILABLE: local Windows global AGENTS.md and E:\\AgentSkills in the current environment. No target repository was supplied or modified.
- Proposed tokens, font, component names, responsive behavior and accessibility improvements are design decisions made for implementation guidance; validate against existing project conventions before adopting them.
