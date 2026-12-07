import { describe, expect, test } from "bun:test";

const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text();

describe("marketplace wiring", () => {
    test("registers user and admin routes behind the marketplace feature", async () => {
        const router = await read("../src/router.tsx");
        expect(router).toContain('path: "/marketplace"');
        expect(router).toContain('path: "/marketplace/orders"');
        expect(router).toContain('path: "/marketplace/publish"');
        expect(router).toContain('path: "/marketplace/read/:id"');
        expect(router).toContain('path: "marketplace", element: <MarketplaceAdminPage />');
        expect(router).toContain('RequireFeature feature="marketplaceEnabled"');
    });

    test("exposes sidebar navigation, page titles and route modules", async () => {
        const sidebar = await read("../src/components/layout/workspace-sidebar-nav.tsx");
        expect(sidebar).toContain('id: "marketplace"');
        expect(sidebar).toContain('to: "/marketplace"');
        const modules = await read("../src/lib/workspace-route-modules.ts");
        expect(modules).toContain("marketplace: preloadableLazy");
        expect(modules).toContain("marketplaceOrders: preloadableLazy");
        expect(modules).toContain("marketplaceReader: preloadableLazy");
        expect(modules).toContain("marketplacePublish: preloadableLazy");
    });

    test("keeps the admin four-tab layout and per-version review material", async () => {
        const page = await read("../src/pages/admin/marketplace/marketplace-page.tsx");
        for (const label of ["内容审核", "市场精选", "订单与争议", "积分对账"]) {
            expect(page).toContain(`label: "${label}"`);
        }
        expect(page).toContain('version.status === "pending"');
        expect(page).toContain("reviewVersion?.scriptContent");
        expect(page).toContain("versionId: pending.id");
    });

    test("purchase uses an idempotency key and license import stays explicit", async () => {
        const api = await read("../src/services/api/marketplace.ts");
        expect(api).toContain('"Idempotency-Key"');
        expect(api).toContain("/licenses/${encodeURIComponent(id)}/import");
        expect(api).toContain("/licenses/${encodeURIComponent(id)}/content");
        expect(api).toContain("/admin/marketplace/orders/${encodeURIComponent(id)}/resolve");
        // HTTP 测试服没有 crypto.randomUUID；同一次购买必须复用同一个兼容幂等键。
        const drawer = await read("../src/pages/marketplace/marketplace-detail-drawers.tsx");
        expect(drawer).not.toContain("crypto.randomUUID(");
        expect(drawer).toContain("createClientUUID");
        expect(drawer).toContain("purchaseKey.current?.listingId");
    });

    test("script reader exposes outline, characters, world and admin preview", async () => {
        const reader = await read("../src/pages/marketplace/script-reader.tsx");
        for (const label of ["正文", "大纲", "角色", "世界设定", "作品信息"]) {
            expect(reader).toContain(`label: "${label}"`);
        }
        expect(reader).toContain("mode");
        const admin = await read("../src/pages/admin/marketplace/marketplace-page.tsx");
        expect(admin).toContain("MarketScriptReader");
        expect(admin).toContain('mode="review"');
    });

    test("marketplace home renders hero, rails and grid from the home payload", async () => {
        const home = await read("../src/pages/marketplace/index.tsx");
        expect(home).toContain("data.hero");
        expect(home).toContain("data.script");
        expect(home).toContain("data.request");
        expect(home).toContain("market-grid");
        // 需求没有参考件时后端历史数据可能返回 null，首屏不能直接取下标。
        expect(home).toContain("item.referenceResources?.[0]");
    });
});
