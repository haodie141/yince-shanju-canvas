import { Button, Input, Select, Skeleton } from "antd";
import { ArrowRight, BookOpenText, Clapperboard, Coins, Plus, Search, Store, Upload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";

import { WorkspacePage } from "@/components/layout/workspace-page";
import { formatCredits } from "@/constant/credits";
import { useUserStore } from "@/stores/use-user-store";
import { getMarketplaceHome, getMarketplaceListings, getMarketplacePolicy, getMarketplaceRequests, type MarketListingView, type MarketRequestView } from "@/services/api/marketplace";
import { MarketplaceListingDrawer, MarketplacePlayBadge, MarketplaceRequestDrawer } from "./marketplace-detail-drawers";
import "./marketplace.css";

const TABS = [
    { key: "featured", label: "精选" },
    { key: "requests", label: "接单大厅" },
    { key: "scripts", label: "剧本市场" },
    { key: "dramas", label: "成品剧" },
] as const;
type MarketTab = (typeof TABS)[number]["key"];

function formatMetaDate(value?: string) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("zh-CN");
}

function CardCover({ url, label }: { url?: string; label: string }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [url]);
    if (!url || failed) {
        return (
            <div className="market-cover-fallback">
                <Clapperboard className="size-5" aria-hidden />
                <span>{label}</span>
            </div>
        );
    }
    return <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

function HeroMedia({ url, label }: { url?: string; label: string }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [url]);
    if (!url || failed) {
        return (
            <div className="market-media-fallback">
                <BookOpenText className="size-7" aria-hidden />
                <span>{label}</span>
            </div>
        );
    }
    return <img className="market-media" src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

function ListingCard({ item, onOpen }: { item: MarketListingView; onOpen: (item: MarketListingView) => void }) {
    const action = item.kind === "drama" ? (item.previewAvailable ? "看样片" : "查看详情") : "试读剧本";
    return (
        <button type="button" className="market-card" onClick={() => onOpen(item)} aria-label={`${action}：${item.title}`}>
            <div className="market-card-media relative">
                <CardCover url={item.coverUrl} label="封面待补充" />
                {item.previewAvailable ? <MarketplacePlayBadge /> : null}
            </div>
            <div className="market-card-body">
                <span className="market-card-title">{item.title}</span>
                <span className="market-card-meta">
                    {item.kind === "drama"
                        ? [item.dramaMeta.episodes ? `${item.dramaMeta.episodes} 集` : "", item.dramaMeta.language, item.dramaMeta.releaseStatus].filter(Boolean).join(" · ") || "成品剧发行"
                        : [item.licenseTerms.kind === "non_exclusive" ? "非独家授权" : "剧本授权", formatMetaDate(item.updatedAt)].filter(Boolean).join(" · ")}
                </span>
                <span className="market-card-foot">
                    <span className="market-pill">{item.kind === "drama" ? "询价" : `${formatCredits(item.priceMicrocredits)} 积分`}</span>
                    <span className="market-card-cta">
                        {action}
                        <ArrowRight className="size-3" aria-hidden />
                    </span>
                </span>
            </div>
        </button>
    );
}

function RequestCard({ item, onOpen }: { item: MarketRequestView; onOpen: (item: MarketRequestView) => void }) {
    const firstReference = item.referenceResources?.[0];
    return (
        <button type="button" className="market-card" onClick={() => onOpen(item)} aria-label={`查看需求：${item.title}`}>
            <div className="market-card-media relative">
                {firstReference?.kind === "video" ? (
                    <video src={firstReference.url} muted preload="metadata" playsInline />
                ) : firstReference?.url ? (
                    <img src={firstReference.url} alt="" loading="lazy" />
                ) : (
                    <div className="market-cover-fallback">
                        <Clapperboard className="size-6" aria-hidden />
                        <span>参考件待补充</span>
                    </div>
                )}
                {firstReference?.kind === "video" ? <MarketplacePlayBadge /> : null}
            </div>
            <div className="market-card-body">
                <span className="market-card-title">{item.title}</span>
                <span className="market-card-meta">{[item.category, `${item.durationDays} 天`, `${item.applicationCount} 个申请`].filter(Boolean).join(" · ")}</span>
                <span className="market-card-foot">
                    <span className="market-pill">预算 {formatCredits(item.budgetMicrocredits)} 积分</span>
                    <span className="market-card-cta">
                        查看需求
                        <ArrowRight className="size-3" aria-hidden />
                    </span>
                </span>
            </div>
        </button>
    );
}

function HeroCard({ item, onOpen }: { item: MarketListingView; onOpen: (item: MarketListingView) => void }) {
    return (
        <button type="button" className="market-hero-main" onClick={() => onOpen(item)} aria-label={`打开 ${item.title} 的样片详情`}>
            <HeroMedia url={item.coverUrl} label="封面待补充" />
            <span className="market-hero-scrim" aria-hidden />
            <span className="market-hero-copy">
                <span className="market-hero-kicker">
                    <Clapperboard className="size-3.5" aria-hidden />
                    市场主推 · 成品剧
                </span>
                <span className="market-hero-title">{item.title}</span>
                <span className="market-hero-summary">{item.summary || "已审核样片，可直接播放并查看发行信息。"}</span>
                <span className="market-hero-foot">
                    <span className="market-pill border-white/20 bg-black/45 text-white/80">{item.sellerName}</span>
                    <span className="market-pill border-white/20 bg-black/45 text-white/80">{item.dramaMeta.episodes ? `${item.dramaMeta.episodes} 集` : "成品剧"}</span>
                    {item.previewAvailable ? (
                        <span className="market-cta-chip">
                            <Clapperboard className="size-3.5" aria-hidden /> 看样片
                        </span>
                    ) : null}
                </span>
            </span>
        </button>
    );
}

function RailScriptCard({ item, onOpen }: { item: MarketListingView; onOpen: (item: MarketListingView) => void }) {
    return (
        <button type="button" className="market-rail-card" onClick={() => onOpen(item)} aria-label={`试读 ${item.title}`}>
            <HeroMedia url={item.coverUrl} label="封面待补充" />
            <span className="market-hero-scrim" aria-hidden />
            <span className="market-rail-body">
                <span className="market-hero-kicker">
                    <BookOpenText className="size-3.5" aria-hidden /> 剧本试读
                </span>
                <span className="market-rail-title">{item.title}</span>
                <span className="market-rail-meta">{item.sampleAvailable ? "试读样章 · 非独家授权" : "查看简介与授权条款"}</span>
                <span className="market-rail-cta">
                    试读剧本
                    <ArrowRight className="size-3" aria-hidden />
                </span>
            </span>
        </button>
    );
}

function RailRequestCard({ item, onOpen }: { item: MarketRequestView; onOpen: (item: MarketRequestView) => void }) {
    const firstReference = item.referenceResources?.[0];
    return (
        <button type="button" className="market-rail-card" onClick={() => onOpen(item)} aria-label={`查看制作需求 ${item.title}`}>
            {firstReference?.kind === "video" ? (
                <video className="market-media" src={firstReference.url} muted preload="metadata" playsInline />
            ) : firstReference?.url ? (
                <img className="market-media" src={firstReference.url} alt="" />
            ) : (
                <div className="market-media-fallback">
                    <Clapperboard className="size-6" aria-hidden />
                    <span>参考件待补充</span>
                </div>
            )}
            <span className="market-hero-scrim" aria-hidden />
            <span className="market-rail-body">
                <span className="market-hero-kicker">
                    <Coins className="size-3.5" aria-hidden /> 接单需求
                </span>
                <span className="market-rail-title">{item.title}</span>
                <span className="market-rail-meta">
                    预算 {formatCredits(item.budgetMicrocredits)} 积分 · {item.durationDays} 天
                </span>
                <span className="market-rail-cta">
                    查看需求
                    <ArrowRight className="size-3" aria-hidden />
                </span>
            </span>
        </button>
    );
}

function EmptyState({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
    return (
        <div className="market-empty">
            <Store className="size-8 text-foreground/35" aria-hidden />
            <strong>{title}</strong>
            <span className="max-w-md text-xs leading-5">{description}</span>
            {action}
        </div>
    );
}

export default function MarketplacePage() {
    const user = useUserStore((state) => state.user);
    const [searchParams, setSearchParams] = useSearchParams();
    const tab = (TABS.some((item) => item.key === searchParams.get("tab")) ? searchParams.get("tab") : "featured") as MarketTab;
    const q = searchParams.get("q") || "";
    const sort = searchParams.get("sort") || "newest";
    const openId = searchParams.get("open") || "";
    const [searchDraft, setSearchDraft] = useState(q);
    const [selectedListing, setSelectedListing] = useState<MarketListingView | null>(null);
    const [selectedRequest, setSelectedRequest] = useState<MarketRequestView | null>(null);
    const [listingDrawerOpen, setListingDrawerOpen] = useState(false);
    const [requestDrawerOpen, setRequestDrawerOpen] = useState(false);

    const updateParams = (patch: Record<string, string>) => {
        const next = new URLSearchParams(searchParams);
        for (const [key, value] of Object.entries(patch)) {
            if (value) next.set(key, value);
            else next.delete(key);
        }
        setSearchParams(next, { replace: true });
    };
    const switchTab = (next: MarketTab) => updateParams({ tab: next, q: "" });
    const submitSearch = () => updateParams({ q: searchDraft.trim(), tab: searchDraft.trim() ? "" : tab });
    const openListing = (item: MarketListingView) => {
        setSelectedListing(item);
        setListingDrawerOpen(true);
    };
    const openRequest = (item: MarketRequestView) => {
        setSelectedRequest(item);
        setRequestDrawerOpen(true);
    };

    const home = useQuery({ queryKey: ["marketplace-home"], queryFn: getMarketplaceHome, enabled: tab === "featured" && !q });
    const policy = useQuery({ queryKey: ["marketplace-policy"], queryFn: getMarketplacePolicy });
    const requests = useQuery({
        queryKey: ["marketplace-requests", q],
        queryFn: () => getMarketplaceRequests({ q, page: 1, pageSize: 24 }),
        enabled: tab === "requests" || Boolean(q),
    });
    const listingKind = tab === "scripts" ? "script" : tab === "dramas" ? "drama" : undefined;
    const listings = useQuery({
        queryKey: ["marketplace-listings", listingKind || "all", q, sort],
        queryFn: () => getMarketplaceListings({ kind: listingKind, q, sort, page: 1, pageSize: 24 }),
        enabled: tab !== "requests" && tab !== "featured" && !q ? true : Boolean(q),
    });

    useEffect(() => {
        if (!openId) return;
        const pool = [home.data?.hero, home.data?.script, ...(home.data?.grid || []), ...(listings.data?.items || []), selectedListing || undefined].filter(Boolean) as MarketListingView[];
        const found = pool.find((entry) => entry.id === openId);
        if (!found) return;
        openListing(found);
        const next = new URLSearchParams(searchParams);
        next.delete("open");
        setSearchParams(next, { replace: true });
    }, [openId, home.data, listings.data, selectedListing, searchParams, setSearchParams]);

    const refresh = () => {
        void home.refetch();
        void listings.refetch();
        void requests.refetch();
    };

    const searchMode = Boolean(q);
    const searchListings = listings.data?.items || [];
    const searchRequests = requests.data?.items || [];
    const currentListings = listings.data?.items || [];
    const loading = searchMode ? listings.isLoading || requests.isLoading : tab === "featured" ? home.isLoading : tab === "requests" ? requests.isLoading : listings.isLoading;

    const content = useMemo(() => {
        if (loading) {
            return (
                <div className="space-y-3">
                    <Skeleton active paragraph={{ rows: 4 }} />
                    <div className="market-grid">
                        {Array.from({ length: 4 }, (_, index) => (
                            <div key={index} className="market-card">
                                <div className="market-card-media animate-pulse bg-foreground/[.06]" />
                                <div className="market-card-body">
                                    <Skeleton active title={false} paragraph={{ rows: 2 }} />
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            );
        }
        if (searchMode) {
            if (!searchListings.length && !searchRequests.length) {
                return <EmptyState title="没有找到匹配的作品或需求" description="尝试更换关键词，或切换到分类浏览已审核内容。" />;
            }
            return (
                <>
                    {searchListings.length ? (
                        <>
                            <div className="market-section-head">
                                <h2>作品</h2>
                                <span className="text-xs text-foreground/50">{searchListings.length} 个结果</span>
                            </div>
                            <div className="market-grid">
                                {searchListings.map((item) => (
                                    <ListingCard key={item.id} item={item} onOpen={openListing} />
                                ))}
                            </div>
                        </>
                    ) : null}
                    {searchRequests.length ? (
                        <>
                            <div className="market-section-head mt-6">
                                <h2>接单需求</h2>
                                <span className="text-xs text-foreground/50">{searchRequests.length} 个结果</span>
                            </div>
                            <div className="market-grid">
                                {searchRequests.map((item) => (
                                    <RequestCard key={item.id} item={item} onOpen={openRequest} />
                                ))}
                            </div>
                        </>
                    ) : null}
                </>
            );
        }
        if (tab === "featured") {
            const data = home.data;
            if (!data || (!data.hero && !data.script && !data.request && !data.grid.length && !data.requests.length)) {
                return (
                    <EmptyState
                        title="市场还在准备第一批内容"
                        description="管理员会在这里配置首屏精选；你也可以先发布制作需求或上架自己的作品。"
                        action={
                            <Link to="/marketplace/publish?type=request">
                                <Button type="primary" size="large" icon={<Plus className="size-4" />}>
                                    发布需求
                                </Button>
                            </Link>
                        }
                    />
                );
            }
            return (
                <>
                    <div className="market-hero">
                        {data.hero ? (
                            <HeroCard item={data.hero} onOpen={openListing} />
                        ) : (
                            <div className="market-hero-main market-empty">
                                <strong>主推位待配置</strong>
                                <span className="text-xs">管理员选择带样片的已审核成品剧后展示</span>
                            </div>
                        )}
                        <div className="market-rail">
                            {data.script ? (
                                <RailScriptCard item={data.script} onOpen={openListing} />
                            ) : (
                                <div className="market-rail-card market-empty text-white/70">
                                    <strong className="text-white">剧本位待配置</strong>
                                </div>
                            )}
                            {data.request ? (
                                <RailRequestCard item={data.request} onOpen={openRequest} />
                            ) : (
                                <div className="market-rail-card market-empty text-white/70">
                                    <strong className="text-white">需求位待配置</strong>
                                </div>
                            )}
                        </div>
                    </div>
                    {data.grid.length ? (
                        <>
                            <div className="market-section-head">
                                <h2>浏览市场</h2>
                                <span className="text-xs text-foreground/50">封面与真实预览</span>
                            </div>
                            <div className="market-grid">
                                {data.grid.map((item) => (
                                    <ListingCard key={item.id} item={item} onOpen={openListing} />
                                ))}
                            </div>
                        </>
                    ) : null}
                </>
            );
        }
        if (tab === "requests") {
            if (!searchRequests.length) {
                return (
                    <EmptyState
                        title="暂时没有开放的接单需求"
                        description="需求审核通过后会出现在这里；发布需求后由管理员审核。"
                        action={
                            <Link to="/marketplace/publish?type=request">
                                <Button type="primary" size="large" icon={<Plus className="size-4" />}>
                                    发布需求
                                </Button>
                            </Link>
                        }
                    />
                );
            }
            return (
                <div className="market-grid">
                    {searchRequests.map((item) => (
                        <RequestCard key={item.id} item={item} onOpen={openRequest} />
                    ))}
                </div>
            );
        }
        if (!currentListings.length) {
            return (
                <EmptyState
                    title={tab === "scripts" ? "暂时没有开放的剧本" : "暂时没有开放的成品剧"}
                    description="作品经管理员审核通过后才会公开展示；已成交版本会保留原条款。"
                    action={
                        <Link to="/marketplace/publish?type=listing">
                            <Button type="primary" size="large" icon={<Upload className="size-4" />}>
                                上架作品
                            </Button>
                        </Link>
                    }
                />
            );
        }
        return (
            <div className="market-grid">
                {currentListings.map((item) => (
                    <ListingCard key={item.id} item={item} onOpen={openListing} />
                ))}
            </div>
        );
    }, [loading, searchMode, searchListings, searchRequests, tab, home.data, currentListings, openListing, openRequest]);

    return (
        <WorkspacePage className="market-shell">
            {policy.data?.paused ? (
                <div className="mb-3 rounded-[var(--r-md)] border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300" role="status">
                    交易市场暂停新交易；已有订单仍可继续交付、验收、争议处理与余额释放。
                </div>
            ) : null}
            <header className="market-head">
                <div className="market-head-row">
                    <div className="market-title-block">
                        <h1 className="market-title">交易市场</h1>
                        <p className="market-subtitle">有封面、有预览的剧本、成品与制作需求</p>
                    </div>
                    <div className="market-actions">
                        <Link to="/marketplace/orders">
                            <Button size="large" icon={<Store className="size-4" />}>
                                我的订单
                            </Button>
                        </Link>
                        <Link to="/marketplace/publish?type=listing">
                            <Button size="large" icon={<Upload className="size-4" />}>
                                上架作品
                            </Button>
                        </Link>
                        <Link to="/marketplace/publish?type=request">
                            <Button size="large" type="primary" icon={<Plus className="size-4" />}>
                                发布需求
                            </Button>
                        </Link>
                    </div>
                </div>
                <div className="market-head-row market-head-tools">
                    <div className="market-tabs" role="tablist" aria-label="交易市场分类">
                        {TABS.map((item) => (
                            <button key={item.key} type="button" role="tab" aria-selected={!searchMode && tab === item.key} className="market-tab" onClick={() => switchTab(item.key)}>
                                {item.label}
                            </button>
                        ))}
                        {searchMode ? (
                            <span className="market-tab" aria-selected>
                                搜索：{q}
                            </span>
                        ) : null}
                    </div>
                    <div className="market-search-group">
                        {tab !== "featured" && !searchMode ? (
                            <Select
                                aria-label="作品排序"
                                size="large"
                                className="market-sort"
                                value={sort}
                                onChange={(value) => updateParams({ sort: value })}
                                options={[
                                    { value: "newest", label: "最新上架" },
                                    { value: "price_asc", label: "价格从低到高" },
                                    { value: "price_desc", label: "价格从高到低" },
                                ]}
                            />
                        ) : null}
                        <Input.Search
                            size="large"
                            className="market-search-control"
                            allowClear
                            prefix={<Search className="size-4 text-foreground/40" aria-hidden />}
                            placeholder="搜索作品、题材或制作需求"
                            value={searchDraft}
                            onChange={(event) => {
                                const value = event.target.value;
                                setSearchDraft(value);
                                if (!value && q) updateParams({ q: "", tab });
                            }}
                            onSearch={submitSearch}
                            enterButton={<Search className="size-4" aria-label="搜索" />}
                            aria-label="搜索交易市场"
                        />
                    </div>
                </div>
            </header>
            {content}
            <MarketplaceListingDrawer listing={selectedListing} open={listingDrawerOpen} onClose={() => setListingDrawerOpen(false)} onChanged={refresh} />
            <MarketplaceRequestDrawer request={selectedRequest} open={requestDrawerOpen} onClose={() => setRequestDrawerOpen(false)} currentUserId={user?.id} onChanged={refresh} />
        </WorkspacePage>
    );
}
