import { App, Button, Input } from "antd";
import { ArrowRight, BookOpenText, Clapperboard, Coins, Play, ShoppingBag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppDrawer } from "@/components/ui/product/app-drawer";
import { formatCredits } from "@/constant/credits";
import { createClientUUID } from "@/lib/client-id";
import { ApiError } from "@/services/api/request";
import {
    applyMarketplaceRequest,
    createMarketplaceInquiry,
    getMarketplaceListing,
    getMarketplaceRequest,
    getMarketplaceRequestApplications,
    marketplaceLicenseContentUrl,
    purchaseMarketplaceListing,
    selectMarketplaceApplication,
    type MarketListingView,
    type MarketReferenceResource,
    type MarketRequestView,
} from "@/services/api/marketplace";
import "./marketplace.css";
import { ScriptBody } from "./script-rich-text";

function licenseKinds(kind: MarketListingView["kind"]) {
    return kind === "script" ? "非独家剧本授权" : "成品剧发行询价";
}

function statusText(status: string) {
    const map: Record<string, string> = {
        open: "待回复",
        replied: "已回复",
        closed: "已关闭",
        pending: "待处理",
        selected: "已成交",
        rejected: "未通过",
        withdrawn: "已撤回",
    };
    return map[status] || status;
}

function purchaseErrorMessage(error: unknown) {
    // 网络层失败不应把 "Network Error" 直接展示给用户；有业务响应时保留后端可读文案。
    if (error instanceof ApiError && error.status !== undefined) return error.message;
    return "购买未完成，请检查网络后重试";
}

function ReferenceMedia({ items }: { items?: MarketReferenceResource[] }) {
    if (!items?.length) return <p className="text-xs text-foreground/55">发布者暂未公开参考件。</p>;
    return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {items.map((item) => (
                <div key={`${item.resourceId}-${item.kind}`} className="overflow-hidden rounded-[var(--r-md)] border border-border bg-black/95">
                    {item.kind === "video" ? <video src={item.url} controls preload="metadata" className="aspect-video w-full object-contain" /> : <img src={item.url} alt="公开参考件" loading="lazy" className="aspect-video w-full object-cover" />}
                </div>
            ))}
        </div>
    );
}

function DetailCover({ url, title, kind }: { url?: string; title: string; kind: MarketListingView["kind"] }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [url]);
    if (!url || failed) {
        return (
            <div className="market-listing-cover-fallback">
                {kind === "drama" ? <Clapperboard className="size-8" aria-hidden /> : <BookOpenText className="size-8" aria-hidden />}
                <span>{title}</span>
                <small>封面待补充</small>
            </div>
        );
    }
    return <img src={url} alt={`${title} 封面`} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

function DrawerFooter({ children }: { children: React.ReactNode }) {
    return <div className="market-drawer-footer">{children}</div>;
}

const DRAWER_STYLES = {
    header: { borderBottom: "1px solid var(--border)" },
    body: { padding: 24 },
    footer: { padding: "12px 24px", borderTop: "1px solid var(--border)", background: "var(--surface)" },
};

export function MarketplaceListingDrawer({ listing, open, onClose, onChanged }: { listing: MarketListingView | null; open: boolean; onClose: () => void; onChanged?: () => void }) {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const [inquiry, setInquiry] = useState({ region: "", purpose: "", timeRange: "", message: "" });
    const [showInquiry, setShowInquiry] = useState(false);
    // 同一次购买意图在连点、超时重试和失败重试时复用同一个幂等键；
    // 成功后清空，下一次购买会生成新键。crypto.randomUUID 在 HTTP 地址不可用，统一走 createClientUUID。
    const purchaseKey = useRef<{ listingId: string; key: string } | null>(null);
    const idempotencyKey = (listingId: string) => {
        if (purchaseKey.current?.listingId !== listingId) {
            purchaseKey.current = { listingId, key: createClientUUID() };
        }
        return purchaseKey.current.key;
    };
    const { data } = useQuery({
        queryKey: ["marketplace-listing-detail", listing?.id],
        queryFn: () => getMarketplaceListing(listing!.id),
        enabled: open && Boolean(listing?.id),
    });
    const detail = data?.item || listing;
    useEffect(() => {
        setShowInquiry(false);
        setInquiry({ region: "", purpose: "", timeRange: "", message: "" });
    }, [listing?.id]);
    const purchase = useMutation({
        mutationFn: () => {
            if (!listing?.id) throw new Error("作品不存在，请刷新后重试");
            return purchaseMarketplaceListing(listing.id, idempotencyKey(listing.id));
        },
        onSuccess: (result) => {
            purchaseKey.current = null;
            message.success("已购买授权，完整剧本已加入订单");
            void queryClient.invalidateQueries({ queryKey: ["marketplace-home"] });
            void queryClient.invalidateQueries({ queryKey: ["marketplace-listings"] });
            void queryClient.invalidateQueries({ queryKey: ["marketplace-orders"] });
            onChanged?.();
            onClose();
            window.location.assign(`/marketplace/orders?order=${encodeURIComponent(result.item.id)}`);
        },
        onError: (error) => {
            // 失败后 useMutation 会自动复位 isPending；保留幂等键，用户重试仍然是同一次购买。
            message.error(purchaseErrorMessage(error));
        },
    });
    const sendInquiry = useMutation({
        mutationFn: () => createMarketplaceInquiry(listing!.id, inquiry),
        onSuccess: () => {
            message.success("询价已发送，卖方回复后会在「我的订单」里更新");
            setShowInquiry(false);
            setInquiry({ region: "", purpose: "", timeRange: "", message: "" });
            void queryClient.invalidateQueries({ queryKey: ["marketplace-inquiries"] });
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "询价失败"),
    });
    if (!detail) return null;
    const terms = detail.licenseTerms;
    const isDrama = detail.kind === "drama";
    const footer = isDrama ? (
        <DrawerFooter>
            <Button size="large" type="primary" onClick={() => setShowInquiry((open) => !open)}>
                发起询价
            </Button>
        </DrawerFooter>
    ) : detail.licensed && detail.licenseId ? (
        <DrawerFooter>
            <span className="market-drawer-footer-note">已购买授权，完整剧本可下载</span>
            <Link to={`/marketplace/orders?order=${encodeURIComponent(detail.orderId || "")}`}>
                <Button size="large">查看订单</Button>
            </Link>
            <Button size="large" type="primary" href={marketplaceLicenseContentUrl(detail.licenseId)}>
                下载完整剧本
            </Button>
        </DrawerFooter>
    ) : (
        <DrawerFooter>
            <Link to={`/marketplace/read/${encodeURIComponent(detail.id)}`}>
                <Button size="large" icon={<BookOpenText className="size-4" />}>
                    进入试读
                </Button>
            </Link>
            <Button size="large" type="primary" icon={<ShoppingBag className="size-4" />} loading={purchase.isPending} disabled={purchase.isPending} onClick={() => purchase.mutate()}>
                购买授权 · {formatCredits(detail.priceMicrocredits)} 积分
            </Button>
        </DrawerFooter>
    );
    return (
        <AppDrawer open={open} onClose={onClose} width="min(760px, 100vw)" title={isDrama ? "成品剧详情" : "剧本详情"} className="market-detail-drawer" styles={DRAWER_STYLES} footer={footer}>
            <div className="market-detail">
                <section className={`market-listing-summary${isDrama ? " is-drama" : ""}`}>
                    <div className="market-listing-cover">
                        <DetailCover url={detail.coverUrl} title={detail.title} kind={detail.kind} />
                    </div>
                    <div className="market-listing-info">
                        <div className="market-pill-row">
                            <span className="market-pill">{licenseKinds(detail.kind)}</span>
                            <span className="market-pill">V{detail.version}</span>
                            {detail.sampleAvailable ? <span className="market-pill">可试读</span> : null}
                        </div>
                        <h2 className="market-listing-title">{detail.title}</h2>
                        <p className="market-listing-seller">
                            发布者<span>{detail.sellerName}</span>
                        </p>
                        {detail.summary ? <p className="market-listing-summary-text">{detail.summary}</p> : null}
                        <dl className="market-listing-facts">
                            <div>
                                <dt>集数</dt>
                                <dd>{detail.dramaMeta.episodes ? `${detail.dramaMeta.episodes} 集` : "—"}</dd>
                            </div>
                            <div>
                                <dt>授权类型</dt>
                                <dd>{isDrama ? "发行询价" : terms.kind === "non_exclusive" ? "非独家" : terms.kind || "非独家"}</dd>
                            </div>
                            <div>
                                <dt>授权范围</dt>
                                <dd>{terms.territory || "—"}</dd>
                            </div>
                            <div>
                                <dt>{isDrama ? "授权价格" : "授权积分"}</dt>
                                <dd className="market-listing-price">
                                    {isDrama ? (
                                        "询价"
                                    ) : (
                                        <>
                                            <Coins className="size-3.5" aria-hidden /> {formatCredits(detail.priceMicrocredits)} 积分
                                        </>
                                    )}
                                </dd>
                            </div>
                        </dl>
                    </div>
                </section>
                {isDrama && detail.previewUrl ? (
                    <section className="market-detail-section">
                        <h3 className="market-detail-section-title">样片</h3>
                        <div className="market-drama-preview">
                            <video key={detail.previewUrl} src={detail.previewUrl} poster={detail.coverUrl} controls autoPlay muted playsInline />
                        </div>
                    </section>
                ) : null}
                {!isDrama ? (
                    <section className="market-detail-section">
                        <h3 className="market-detail-section-title">授权条款</h3>
                        <dl className="market-detail-grid">
                            <div className="market-detail-fact">
                                <dt>授权期限</dt>
                                <dd>{terms.term || "按授权条款"}</dd>
                            </div>
                            <div className="market-detail-fact">
                                <dt>渠道范围</dt>
                                <dd>{terms.channels || "按授权条款"}</dd>
                            </div>
                            <div className="market-detail-fact">
                                <dt>改编范围</dt>
                                <dd>{terms.adaptation || "按授权条款"}</dd>
                            </div>
                        </dl>
                    </section>
                ) : null}
                {detail.sampleAvailable && detail.sampleText ? (
                    <section className="market-detail-section">
                        <h3 className="market-detail-section-title">试读样章</h3>
                        <div className="market-sample market-sample-rich">
                            <ScriptBody text={detail.sampleText} />
                        </div>
                        <Link to={`/marketplace/read/${encodeURIComponent(detail.id)}`} className="market-inline-link">
                            进入阅读页查看完整目录
                            <ArrowRight className="size-3.5" aria-hidden />
                        </Link>
                    </section>
                ) : null}
                {!isDrama ? (
                    <p className="market-detail-note">购买后可在订单中下载完整剧本并导入短剧草稿；已成交版本保留原条款。</p>
                ) : (
                    <section className="market-detail-section">
                        <h3 className="market-detail-section-title">发行信息</h3>
                        <dl className="market-detail-grid">
                            <div className="market-detail-fact">
                                <dt>语言</dt>
                                <dd>{detail.dramaMeta.language || "—"}</dd>
                            </div>
                            <div className="market-detail-fact">
                                <dt>发行状态</dt>
                                <dd>{detail.dramaMeta.releaseStatus || "—"}</dd>
                            </div>
                            <div className="market-detail-fact">
                                <dt>可授权地区</dt>
                                <dd>{(detail.dramaMeta.regions || []).join("、") || "—"}</dd>
                            </div>
                        </dl>
                        <p className="market-detail-note">首版仅支持站内询价与回复；正式发行授权成交待业务确认后开放。</p>
                        {showInquiry ? (
                            <div className="market-form market-inquiry-form">
                                <label className="market-field">
                                    <span className="market-field-label">意向地区</span>
                                    <Input placeholder="例如 中国大陆 / 东南亚" value={inquiry.region} onChange={(event) => setInquiry((current) => ({ ...current, region: event.target.value }))} />
                                </label>
                                <label className="market-field">
                                    <span className="market-field-label">用途或渠道</span>
                                    <Input placeholder="例如 短视频平台独播" value={inquiry.purpose} onChange={(event) => setInquiry((current) => ({ ...current, purpose: event.target.value }))} />
                                </label>
                                <label className="market-field">
                                    <span className="market-field-label">时间范围</span>
                                    <Input placeholder="例如 2027 上半年" value={inquiry.timeRange} onChange={(event) => setInquiry((current) => ({ ...current, timeRange: event.target.value }))} />
                                </label>
                                <label className="market-field">
                                    <span className="market-field-label">发行计划与素材要求</span>
                                    <Input.TextArea rows={3} placeholder="请说明发行计划与对素材的要求" value={inquiry.message} onChange={(event) => setInquiry((current) => ({ ...current, message: event.target.value }))} />
                                </label>
                                <Button size="large" type="primary" loading={sendInquiry.isPending} disabled={sendInquiry.isPending} onClick={() => sendInquiry.mutate()}>
                                    发送询价
                                </Button>
                            </div>
                        ) : null}
                    </section>
                )}
            </div>
        </AppDrawer>
    );
}

export function MarketplaceRequestDrawer({ request, open, onClose, currentUserId, onChanged }: { request: MarketRequestView | null; open: boolean; onClose: () => void; currentUserId?: string; onChanged?: () => void }) {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const [application, setApplication] = useState("");
    const [applied, setApplied] = useState(false);
    useEffect(() => {
        setApplication("");
        setApplied(false);
    }, [request?.id]);
    const { data } = useQuery({
        queryKey: ["marketplace-request-detail", request?.id],
        queryFn: () => getMarketplaceRequest(request!.id),
        enabled: open && Boolean(request?.id),
    });
    const detail = data?.item || request;
    const { data: applications } = useQuery({
        queryKey: ["marketplace-request-applications", request?.id],
        queryFn: () => getMarketplaceRequestApplications(request!.id),
        enabled: open && Boolean(request?.mine),
    });
    const apply = useMutation({
        mutationFn: () => applyMarketplaceRequest(request!.id, { message: application, portfolioResources: [] }),
        onSuccess: () => {
            setApplied(true);
            message.success("接单申请已提交");
            setApplication("");
            void queryClient.invalidateQueries({ queryKey: ["marketplace-requests"] });
            void queryClient.invalidateQueries({ queryKey: ["marketplace-request-detail"] });
            onChanged?.();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "申请失败"),
    });
    const select = useMutation({
        mutationFn: (applicationId: string) => selectMarketplaceApplication(request!.id, applicationId),
        onSuccess: (result) => {
            message.success("已选定接单者，订单已创建并冻结积分");
            void queryClient.invalidateQueries({ queryKey: ["marketplace-requests"] });
            void queryClient.invalidateQueries({ queryKey: ["marketplace-orders"] });
            onChanged?.();
            onClose();
            window.location.assign(`/marketplace/orders?order=${encodeURIComponent(result.item.id)}`);
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "选定失败"),
    });
    if (!detail) return null;
    const appliedNow = applied || Boolean(detail.myApplication);
    const footer = detail.mine ? (
        <DrawerFooter>
            <Button size="large" onClick={onClose}>
                关闭
            </Button>
        </DrawerFooter>
    ) : appliedNow ? (
        <DrawerFooter>
            <span className="market-applied-pill">已申请</span>
        </DrawerFooter>
    ) : detail.canApply ? (
        <DrawerFooter>
            <span className="market-drawer-footer-note">需求方选定接单人后才创建订单并冻结积分</span>
            <Button size="large" type="primary" loading={apply.isPending} disabled={apply.isPending} onClick={() => apply.mutate()}>
                提交申请
            </Button>
        </DrawerFooter>
    ) : null;
    return (
        <AppDrawer open={open} onClose={onClose} width="min(760px, 100vw)" title="需求详情" className="market-detail-drawer" styles={DRAWER_STYLES} footer={footer}>
            <div className="market-detail">
                <section className="market-request-head">
                    <div className="market-pill-row">
                        <span className="market-pill">{detail.category || "制作需求"}</span>
                        <span className="market-pill">{detail.applicationCount} 个申请</span>
                    </div>
                    <h2 className="market-listing-title">{detail.title}</h2>
                    <p className="market-listing-seller">
                        发布者<span>{detail.buyerName}</span>
                    </p>
                    <p className="market-listing-summary-text">{detail.summary}</p>
                </section>
                <section className="market-detail-section">
                    <h3 className="market-detail-section-title">预算与工期</h3>
                    <div className="market-detail-grid">
                        <div className="market-detail-fact">
                            <dt>预算</dt>
                            <dd className="market-listing-price">
                                <Coins className="size-3.5" aria-hidden /> {formatCredits(detail.budgetMicrocredits)} 积分
                            </dd>
                        </div>
                        <div className="market-detail-fact">
                            <dt>工期</dt>
                            <dd>{detail.durationDays} 天</dd>
                        </div>
                    </div>
                </section>
                <section className="market-detail-section">
                    <h3 className="market-detail-section-title">交付与修改</h3>
                    <div className="market-detail-grid">
                        <div className="market-detail-fact">
                            <dt>交付规格</dt>
                            <dd>{detail.deliverableSpec || "按需求约定"}</dd>
                        </div>
                        <div className="market-detail-fact">
                            <dt>修改范围</dt>
                            <dd>{detail.revisionScope || "按约定"}</dd>
                        </div>
                    </div>
                </section>
                <section className="market-detail-section">
                    <h3 className="market-detail-section-title">公开参考件</h3>
                    <ReferenceMedia items={detail.referenceResources} />
                </section>
                {detail.mine ? (
                    <section className="market-detail-section">
                        <h3 className="market-detail-section-title">收到的接单申请</h3>
                        {(applications?.items || []).length === 0 ? <p className="text-xs text-foreground/55">还没有创作者申请。</p> : null}
                        {(applications?.items || []).map((item) => (
                            <div key={item.id} className="market-application-card">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <strong className="text-sm">{item.sellerName || item.sellerId}</strong>
                                    <span className="market-pill">{statusText(item.status)}</span>
                                </div>
                                {item.message ? <p className="mt-2 text-xs leading-5 text-foreground/65">{item.message}</p> : null}
                                {item.status === "pending" ? (
                                    <Button className="mt-2" type="primary" size="small" loading={select.isPending} onClick={() => select.mutate(item.id)}>
                                        选定此接单者
                                    </Button>
                                ) : null}
                            </div>
                        ))}
                    </section>
                ) : appliedNow ? (
                    <section className="market-detail-section market-apply-section">
                        <div className="market-reader-panel-head">
                            <h3 className="market-detail-section-title">我的申请</h3>
                            <span className="market-applied-pill">已申请</span>
                        </div>
                        {detail.myApplication?.message ? <p className="text-xs leading-5 text-foreground/65">{detail.myApplication.message}</p> : null}
                        <p className="market-apply-hint">需求方选定接单人后才创建订单并冻结积分；同一账号同一需求只能保留一份有效申请。</p>
                    </section>
                ) : detail.canApply ? (
                    <section className="market-detail-section market-apply-section">
                        <h3 className="market-detail-section-title">接单申请</h3>
                        <label className="market-field">
                            <span className="market-field-label">申请说明</span>
                            <Input.TextArea rows={4} placeholder="说明你的制作方案、过往作品或可交付时间" value={application} onChange={(event) => setApplication(event.target.value)} />
                        </label>
                        <p className="market-apply-hint">需求方选定接单人后才创建订单并冻结积分；同一账号同一需求只能保留一份有效申请。</p>
                    </section>
                ) : (
                    <p className="text-xs text-foreground/55">该需求当前不接受新的申请。</p>
                )}
            </div>
        </AppDrawer>
    );
}

export function MarketplacePlayBadge() {
    return (
        <span className="market-play-badge" aria-hidden>
            <span>
                <Play className="size-4" />
            </span>
        </span>
    );
}
