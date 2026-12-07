import { App, Button, Input, InputNumber, Popconfirm, Segmented, Select, Switch, Table, Tabs, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { BookOpenText, Check, Download, Eye, RefreshCw, Search, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { AppDrawer } from "@/components/ui/product/app-drawer";
import { formatCredits } from "@/constant/credits";
import { MarketScriptReader } from "@/pages/marketplace/script-reader";
import {
    getAdminMarketplaceFeatured,
    getAdminMarketplaceLedger,
    getAdminMarketplaceListing,
    getAdminMarketplaceListings,
    getAdminMarketplaceOrders,
    getAdminMarketplacePolicy,
    getAdminMarketplaceRequest,
    getAdminMarketplaceRequests,
    grantAdminMarketplaceCredits,
    offlineAdminMarketplaceListing,
    resolveAdminMarketplaceOrder,
    reviewAdminMarketplaceListing,
    reviewAdminMarketplaceRequest,
    saveAdminMarketplaceFeatured,
    updateAdminMarketplacePolicy,
    type MarketAdminListingView,
    type MarketAdminRequestView,
    type MarketFeaturedKind,
    type MarketFeaturedSlotView,
    type MarketLedgerView,
    type MarketOrderView,
} from "@/services/api/marketplace";
import { AdminPageFrame } from "../components/admin-shell";

const TAB_KEYS = ["review", "featured", "orders", "ledger"] as const;
type AdminMarketTab = (typeof TAB_KEYS)[number];

const LISTING_STATUS: Record<string, string> = { draft: "草稿", pending: "待审核", approved: "已上架", rejected: "已退回", offline: "已下架" };
const REQUEST_STATUS: Record<string, string> = { draft: "草稿", pending: "待审核", approved: "接单中", rejected: "已退回", awarded: "已成交", closed: "已关闭" };
const ORDER_STATUS: Record<string, string> = { pending_delivery: "待交付", pending_acceptance: "待验收", revision: "待返修", completed: "已完成", cancelled: "已取消", disputed: "争议中", refunded: "已退款" };

function time(value?: string) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("zh-CN", { hour12: false });
}

function statusTag(status: string, labels: Record<string, string>) {
    const color = status === "approved" || status === "completed" ? "green" : status === "disputed" || status === "rejected" ? "red" : status === "pending" ? "gold" : "default";
    return <Tag color={color}>{labels[status] || status}</Tag>;
}

function ListingReviewDrawer({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const [note, setNote] = useState("");
    const [previewOpen, setPreviewOpen] = useState(false);
    const [previewMode, setPreviewMode] = useState<"full" | "public">("full");
    const { data, isLoading } = useQuery({ queryKey: ["admin-market-listing", id], queryFn: () => getAdminMarketplaceListing(id), enabled: open && Boolean(id) });
    const item = data?.item;
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["admin-market-listing", id] });
        void queryClient.invalidateQueries({ queryKey: ["admin-market-listings"] });
        void queryClient.invalidateQueries({ queryKey: ["marketplace-home"] });
        void queryClient.invalidateQueries({ queryKey: ["marketplace-listings"] });
    };
    const review = useMutation({
        mutationFn: ({ versionId, decision }: { versionId: string; decision: "approved" | "rejected" }) => reviewAdminMarketplaceListing(id, versionId, decision, note),
        onSuccess: () => {
            message.success("审核结果已保存");
            setNote("");
            refresh();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "审核失败"),
    });
    const offline = useMutation({
        mutationFn: () => offlineAdminMarketplaceListing(id, note),
        onSuccess: () => {
            message.success("作品已下架");
            setNote("");
            refresh();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "下架失败"),
    });
    const pending = item?.versions?.find((version) => version.status === "pending");
    const reviewVersion = pending || item?.versions?.[0];
    const approvedVersion = item?.versions?.find((version) => version.status === "approved" && version.id !== pending?.id);
    const proofs = reviewVersion?.rightsProofs?.length ? reviewVersion.rightsProofs : item?.rightsProofs || [];
    return (
        <AppDrawer open={open} onClose={onClose} width={860} title={item?.title || "作品审核"}>
            {isLoading ? <div>加载中…</div> : null}
            {item ? (
                <div className="market-detail">
                    <div className="flex flex-wrap items-center gap-2">
                        <Tag color={item.status === "approved" ? "green" : item.status === "rejected" ? "red" : "gold"}>{LISTING_STATUS[item.status] || item.status}</Tag>
                        <span className="market-pill">{item.kind === "script" ? "剧本" : "成品剧"}</span>
                        <span className="market-pill">发布者 {item.sellerName}</span>
                        <span className="market-pill">当前版本 V{item.version}</span>
                        {pending ? <span className="market-pill">审核对象 V{pending.version}</span> : null}
                    </div>
                    <div className="grid gap-3 md:grid-cols-2">
                        <div className="market-detail-media">{reviewVersion?.coverUrl ? <img src={reviewVersion.coverUrl} alt="封面" /> : <div className="grid h-full place-items-center text-xs text-white/60">无封面</div>}</div>
                        <div className="market-detail-media">
                            {item.kind === "drama" && reviewVersion?.previewUrl ? (
                                <video src={reviewVersion.previewUrl} controls preload="metadata" />
                            ) : (
                                <div className="market-sample h-full">{reviewVersion?.sampleText || reviewVersion?.summary || "无试读内容"}</div>
                            )}
                        </div>
                    </div>
                    <div className="market-detail-grid">
                        <div className="market-detail-fact">
                            <dt>价格</dt>
                            <dd>{item.kind === "script" ? `${formatCredits(reviewVersion?.priceMicrocredits ?? item.priceMicrocredits)} 积分` : "发行询价"}</dd>
                        </div>
                        <div className="market-detail-fact">
                            <dt>权利来源</dt>
                            <dd>{reviewVersion?.rightsSource || item.rightsSource || "未填写"}</dd>
                        </div>
                        <div className="market-detail-fact">
                            <dt>授权地区 / 期限</dt>
                            <dd>{[(reviewVersion?.licenseTerms || item.licenseTerms).territory, (reviewVersion?.licenseTerms || item.licenseTerms).term].filter(Boolean).join(" · ") || "—"}</dd>
                        </div>
                        <div className="market-detail-fact">
                            <dt>提交时间</dt>
                            <dd>{time(pending?.submittedAt || item.updatedAt)}</dd>
                        </div>
                    </div>
                    <section className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold">仅管理员可见的完整稿与权利证明（{pending ? `待审 V${pending.version}` : "最新版本"}）</h3>
                            {item.kind === "script" && reviewVersion ? (
                                <Button icon={<BookOpenText className="size-4" />} onClick={() => setPreviewOpen(true)}>
                                    阅读预览 V{reviewVersion.version}
                                </Button>
                            ) : null}
                        </div>
                        {item.kind === "script" ? <div className="market-sample">{reviewVersion?.scriptContent || "完整剧本未提交"}</div> : null}
                        {pending && approvedVersion?.scriptPublicSummary && reviewVersion?.scriptPublicSummary ? (
                            <div className="rounded-[var(--r-md)] border border-border p-3 text-xs leading-6">
                                <strong>相对已通过 V{approvedVersion.version} 的公开范围变化：</strong>
                                <br />
                                公开正文 {approvedVersion.scriptPublicSummary.chapters} → {reviewVersion.scriptPublicSummary.chapters} 章；公开大纲 {approvedVersion.scriptPublicSummary.outlineEpisodes} → {reviewVersion.scriptPublicSummary.outlineEpisodes}{" "}
                                集；公开角色 {approvedVersion.scriptPublicSummary.characters} → {reviewVersion.scriptPublicSummary.characters} 个；公开设定 {approvedVersion.scriptPublicSummary.worldItems} → {reviewVersion.scriptPublicSummary.worldItems}{" "}
                                条；公开配图 {(approvedVersion.scriptPublicSummary.characterImages ?? 0) + (approvedVersion.scriptPublicSummary.worldImages ?? 0)} →{" "}
                                {(reviewVersion.scriptPublicSummary.characterImages ?? 0) + (reviewVersion.scriptPublicSummary.worldImages ?? 0)} 张。
                            </div>
                        ) : null}
                        {proofs.length ? (
                            <div className="flex flex-wrap gap-2">
                                {proofs.map((proof) => (
                                    <a key={proof.resourceId} href={proof.url} target="_blank" rel="noreferrer" className="market-pill">
                                        <Download className="size-3" aria-hidden /> 证明材料
                                    </a>
                                ))}
                            </div>
                        ) : (
                            <p className="text-xs text-foreground/55">未上传权利证明材料。</p>
                        )}
                    </section>
                    <section className="space-y-2">
                        <h3 className="text-sm font-semibold">版本记录</h3>
                        {(item.versions || []).map((version) => (
                            <div key={version.id} className="rounded-[var(--r-md)] border border-border p-3 text-xs">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span>
                                        V{version.version} · {LISTING_STATUS[version.status] || version.status}
                                    </span>
                                    <span className="text-foreground/50">{time(version.createdAt)}</span>
                                </div>
                                {version.reviewNote ? <p className="mt-1 text-red-600 dark:text-red-400">审核意见：{version.reviewNote}</p> : null}
                            </div>
                        ))}
                    </section>
                    <section className="space-y-2 border-t border-border pt-4">
                        <h3 className="text-sm font-semibold">处理</h3>
                        <Input.TextArea rows={2} placeholder="退回或下架必须填写原因，通过时可选填" value={note} onChange={(event) => setNote(event.target.value)} />
                        <div className="flex flex-wrap gap-2">
                            {pending ? (
                                <>
                                    <Button type="primary" icon={<Check className="size-4" />} loading={review.isPending} onClick={() => review.mutate({ versionId: pending.id, decision: "approved" })}>
                                        通过 V{pending.version}
                                    </Button>
                                    <Popconfirm title="退回该版本？" description="退回必须填写原因" onConfirm={() => review.mutate({ versionId: pending.id, decision: "rejected" })}>
                                        <Button danger icon={<X className="size-4" />} loading={review.isPending}>
                                            退回修改
                                        </Button>
                                    </Popconfirm>
                                </>
                            ) : (
                                <span className="text-xs text-foreground/55">没有待审核版本。</span>
                            )}
                            {item.status === "approved" ? (
                                <Popconfirm title="下架该作品？" description="下架后停止新成交，已有订单仍可继续履约" onConfirm={() => offline.mutate()}>
                                    <Button danger loading={offline.isPending}>
                                        下架作品
                                    </Button>
                                </Popconfirm>
                            ) : null}
                        </div>
                    </section>
                </div>
            ) : null}
            <AppDrawer open={previewOpen} onClose={() => setPreviewOpen(false)} width="min(960px, 100vw)" title={`阅读预览 · V${reviewVersion?.version ?? ""}`} styles={{ body: { padding: 24 } }}>
                {reviewVersion ? (
                    <>
                        {reviewVersion.scriptBundle && reviewVersion.scriptPublicBundle ? (
                            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                                <Segmented
                                    value={previewMode}
                                    onChange={(value) => setPreviewMode(value as "full" | "public")}
                                    options={[
                                        { value: "full", label: "完整稿件" },
                                        { value: "public", label: "买家视角" },
                                    ]}
                                />
                                <span className="text-xs text-foreground/55">
                                    {previewMode === "public"
                                        ? `公开：${reviewVersion.scriptPublicSummary?.chapters ?? 0} 章 · ${reviewVersion.scriptPublicSummary?.outlineEpisodes ?? 0} 集大纲 · ${reviewVersion.scriptPublicSummary?.characters ?? 0} 角色 · ${reviewVersion.scriptPublicSummary?.worldItems ?? 0} 条设定 · ${(reviewVersion.scriptPublicSummary?.characterImages ?? 0) + (reviewVersion.scriptPublicSummary?.worldImages ?? 0)} 张配图`
                                        : `完整：${reviewVersion.scriptSummary?.chapters ?? 0} 章 · ${reviewVersion.scriptSummary?.shots ?? 0} 分镜 · ${reviewVersion.scriptSummary?.characters ?? 0} 角色 · ${reviewVersion.scriptSummary?.worldItems ?? 0} 条设定`}
                                </span>
                            </div>
                        ) : null}
                        <MarketScriptReader
                            mode="review"
                            data={{
                                id: item?.id,
                                kind: "script",
                                title: reviewVersion.title,
                                summary: reviewVersion.summary,
                                coverUrl: reviewVersion.coverUrl,
                                sellerName: item?.sellerName,
                                version: reviewVersion.version,
                                priceMicrocredits: reviewVersion.priceMicrocredits,
                                licenseTerms: reviewVersion.licenseTerms,
                                dramaMeta: reviewVersion.dramaMeta,
                                scriptBundle: previewMode === "public" ? reviewVersion.scriptPublicBundle : reviewVersion.scriptBundle,
                                sampleText: previewMode === "full" ? reviewVersion.sampleText : undefined,
                                scriptContent: previewMode === "full" ? reviewVersion.scriptContent : undefined,
                                outlineContent: previewMode === "full" ? reviewVersion.outlineContent : undefined,
                                charactersContent: previewMode === "full" ? reviewVersion.charactersContent : undefined,
                                worldContent: previewMode === "full" ? reviewVersion.worldContent : undefined,
                            }}
                        />
                    </>
                ) : null}
            </AppDrawer>
        </AppDrawer>
    );
}

function RequestReviewDrawer({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const [note, setNote] = useState("");
    const { data, isLoading } = useQuery({ queryKey: ["admin-market-request", id], queryFn: () => getAdminMarketplaceRequest(id), enabled: open && Boolean(id) });
    const item = data?.item;
    const review = useMutation({
        mutationFn: (decision: "approved" | "rejected") => reviewAdminMarketplaceRequest(id, decision, note),
        onSuccess: () => {
            message.success("需求审核已保存");
            setNote("");
            void queryClient.invalidateQueries({ queryKey: ["admin-market-requests"] });
            void queryClient.invalidateQueries({ queryKey: ["admin-market-request", id] });
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "审核失败"),
    });
    return (
        <AppDrawer open={open} onClose={onClose} width={760} title={item?.title || "需求审核"}>
            {isLoading ? <div>加载中…</div> : null}
            {item ? (
                <div className="market-detail">
                    <div className="flex flex-wrap items-center gap-2">
                        {statusTag(item.status, REQUEST_STATUS)}
                        <span className="market-pill">{item.buyerName}</span>
                        <span className="market-pill">预算 {formatCredits(item.budgetMicrocredits)} 积分</span>
                        <span className="market-pill">工期 {item.durationDays} 天</span>
                    </div>
                    <p className="text-sm leading-6 text-foreground/72">{item.summary}</p>
                    <div className="market-detail-grid">
                        <div className="market-detail-fact">
                            <dt>交付规格</dt>
                            <dd>{item.deliverableSpec || "—"}</dd>
                        </div>
                        <div className="market-detail-fact">
                            <dt>修改范围</dt>
                            <dd>{item.revisionScope || "—"}</dd>
                        </div>
                        <div className="market-detail-fact">
                            <dt>分类</dt>
                            <dd>{item.category || "—"}</dd>
                        </div>
                        <div className="market-detail-fact">
                            <dt>提交时间</dt>
                            <dd>{time(item.createdAt)}</dd>
                        </div>
                    </div>
                    <section className="space-y-2">
                        <h3 className="text-sm font-semibold">公开参考件</h3>
                        {item.referenceResources?.length ? (
                            <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                                {item.referenceResources.map((ref) => (
                                    <div key={ref.resourceId} className="overflow-hidden rounded-[var(--r-md)] border border-border bg-black/90">
                                        {ref.kind === "video" ? <video src={ref.url} controls preload="metadata" className="aspect-video w-full object-contain" /> : <img src={ref.url} alt="" className="aspect-video w-full object-cover" />}
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="text-xs text-foreground/55">无公开参考件。</p>
                        )}
                    </section>
                    {item.confidentialNotes ? <div className="market-sample">保密附件说明：{item.confidentialNotes}</div> : null}
                    <section className="space-y-2 border-t border-border pt-4">
                        <Input.TextArea rows={2} placeholder="退回必须填写原因，通过时可选填" value={note} onChange={(event) => setNote(event.target.value)} />
                        <div className="flex gap-2">
                            {item.status === "pending" ? (
                                <>
                                    <Button type="primary" loading={review.isPending} onClick={() => review.mutate("approved")}>
                                        通过需求
                                    </Button>
                                    <Popconfirm title="退回该需求？" description="退回必须填写原因" onConfirm={() => review.mutate("rejected")}>
                                        <Button danger loading={review.isPending}>
                                            退回修改
                                        </Button>
                                    </Popconfirm>
                                </>
                            ) : (
                                <span className="text-xs text-foreground/55">该需求不是待审核状态。</span>
                            )}
                        </div>
                    </section>
                </div>
            ) : null}
        </AppDrawer>
    );
}

function AdminOrderDrawer({ order, open, onClose }: { order: MarketOrderView | null; open: boolean; onClose: () => void }) {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const [note, setNote] = useState("");
    const resolve = useMutation({
        mutationFn: (action: "settle" | "refund") => resolveAdminMarketplaceOrder(order!.id, action, note),
        onSuccess: () => {
            message.success("争议处理完成");
            setNote("");
            void queryClient.invalidateQueries({ queryKey: ["admin-market-orders"] });
            void queryClient.invalidateQueries({ queryKey: ["admin-market-ledger"] });
            onClose();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "处理失败"),
    });
    if (!order) return null;
    return (
        <AppDrawer open={open} onClose={onClose} width={760} title={`${order.orderNo} · ${order.title}`}>
            <div className="market-detail">
                <div className="flex flex-wrap gap-2">
                    {statusTag(order.status, ORDER_STATUS)}
                    <span className="market-pill">{order.kind === "request" ? "制作接单" : "剧本授权"}</span>
                    <span className="market-pill">
                        {order.buyerName} → {order.sellerName}
                    </span>
                    <span className="market-pill">{formatCredits(order.amountMicrocredits)} 积分</span>
                </div>
                {order.disputeReason ? <div className="market-sample">争议原因：{order.disputeReason}</div> : null}
                {order.revisionNote ? <div className="market-sample">返修要求：{order.revisionNote}</div> : null}
                <section className="space-y-2">
                    <h3 className="text-sm font-semibold">交付版本（{order.deliveries.length}）</h3>
                    {order.deliveries.map((item) => (
                        <div key={item.id} className="rounded-[var(--r-md)] border border-border p-3 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <strong>
                                    V{item.version} · {item.kind}
                                </strong>
                                <span className="text-foreground/50">{time(item.createdAt)}</span>
                            </div>
                            {item.note ? <p className="mt-1 text-foreground/65">{item.note}</p> : null}
                            {item.content ? <div className="market-sample mt-2">{item.content}</div> : null}
                            {item.resources?.length ? (
                                <div className="mt-2 flex flex-wrap gap-2">
                                    {item.resources.map((resource) => (
                                        <a key={resource.resourceId} href={resource.url} className="market-pill" target="_blank" rel="noreferrer">
                                            <Download className="size-3" aria-hidden /> 交付文件
                                        </a>
                                    ))}
                                </div>
                            ) : null}
                        </div>
                    ))}
                </section>
                {order.status === "disputed" ? (
                    <section className="space-y-2 border-t border-border pt-4">
                        <h3 className="text-sm font-semibold">争议处理</h3>
                        <Input.TextArea rows={2} placeholder="处理理由（必填，会写入审计）" value={note} onChange={(event) => setNote(event.target.value)} />
                        <div className="flex gap-2">
                            <Popconfirm title="结算给卖方？" description="订单与积分流水将在同一事务内完成，不能重复处理" onConfirm={() => resolve.mutate("settle")}>
                                <Button type="primary" loading={resolve.isPending}>
                                    结算给卖方
                                </Button>
                            </Popconfirm>
                            <Popconfirm title="退回买方？" description="冻结额度将原路释放，操作不可重复" onConfirm={() => resolve.mutate("refund")}>
                                <Button danger loading={resolve.isPending}>
                                    退回买方
                                </Button>
                            </Popconfirm>
                        </div>
                    </section>
                ) : null}
            </div>
        </AppDrawer>
    );
}

function ReviewTab() {
    const [tab, setTab] = useState<"listings" | "requests">("listings");
    const [q, setQ] = useState("");
    const [status, setStatus] = useState("");
    const [listingId, setListingId] = useState("");
    const [requestId, setRequestId] = useState("");
    const listings = useQuery({ queryKey: ["admin-market-listings", q, status], queryFn: () => getAdminMarketplaceListings({ q, status, page: 1, pageSize: 50 }) });
    const requests = useQuery({ queryKey: ["admin-market-requests", q, status], queryFn: () => getAdminMarketplaceRequests({ q, status, page: 1, pageSize: 50 }) });
    return (
        <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
                <Tabs
                    activeKey={tab}
                    onChange={(key) => setTab(key as "listings" | "requests")}
                    items={[
                        { key: "listings", label: "作品审核" },
                        { key: "requests", label: "需求审核" },
                    ]}
                />
                <Input prefix={<Search className="size-4 text-foreground/40" />} placeholder="搜索标题" className="w-56" value={q} onChange={(event) => setQ(event.target.value)} allowClear />
                <Select className="w-36" value={status} onChange={setStatus} options={[{ value: "", label: "全部状态" }, ...Object.entries(tab === "listings" ? LISTING_STATUS : REQUEST_STATUS).map(([value, label]) => ({ value, label }))]} />
            </div>
            {tab === "listings" ? (
                <Table<MarketAdminListingView>
                    rowKey="id"
                    size="small"
                    loading={listings.isLoading}
                    dataSource={listings.data?.items || []}
                    pagination={{ pageSize: 20, total: listings.data?.total, showSizeChanger: false }}
                    columns={[
                        { title: "类型", dataIndex: "kind", width: 80, render: (value) => (value === "script" ? "剧本" : "成品剧") },
                        { title: "标题", dataIndex: "title", ellipsis: true },
                        { title: "发布者", dataIndex: "sellerName", width: 120 },
                        { title: "版本", dataIndex: "version", width: 70, render: (value) => `V${value}` },
                        { title: "状态", dataIndex: "status", width: 90, render: (value) => statusTag(value, LISTING_STATUS) },
                        { title: "提交时间", dataIndex: "updatedAt", width: 170, render: time },
                        {
                            title: "操作",
                            width: 100,
                            render: (_, record) => (
                                <Button size="small" icon={<Eye className="size-3.5" />} onClick={() => setListingId(record.id)}>
                                    审核
                                </Button>
                            ),
                        },
                    ]}
                />
            ) : (
                <Table<MarketAdminRequestView>
                    rowKey="id"
                    size="small"
                    loading={requests.isLoading}
                    dataSource={requests.data?.items || []}
                    pagination={{ pageSize: 20, total: requests.data?.total, showSizeChanger: false }}
                    columns={[
                        { title: "标题", dataIndex: "title", ellipsis: true },
                        { title: "发布者", dataIndex: "buyerName", width: 120 },
                        { title: "预算", dataIndex: "budgetMicrocredits", width: 110, render: (value) => `${formatCredits(value)} 积分` },
                        { title: "状态", dataIndex: "status", width: 90, render: (value) => statusTag(value, REQUEST_STATUS) },
                        { title: "提交时间", dataIndex: "createdAt", width: 170, render: time },
                        {
                            title: "操作",
                            width: 100,
                            render: (_, record) => (
                                <Button size="small" icon={<Eye className="size-3.5" />} onClick={() => setRequestId(record.id)}>
                                    审核
                                </Button>
                            ),
                        },
                    ]}
                />
            )}
            <ListingReviewDrawer id={listingId} open={Boolean(listingId)} onClose={() => setListingId("")} />
            <RequestReviewDrawer id={requestId} open={Boolean(requestId)} onClose={() => setRequestId("")} />
        </>
    );
}

function FeaturedTab() {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const featured = useQuery({ queryKey: ["admin-market-featured"], queryFn: getAdminMarketplaceFeatured });
    const listings = useQuery({ queryKey: ["admin-market-featured-listings"], queryFn: () => getAdminMarketplaceListings({ status: "approved", page: 1, pageSize: 50 }) });
    const requests = useQuery({ queryKey: ["admin-market-featured-requests"], queryFn: () => getAdminMarketplaceRequests({ status: "approved", page: 1, pageSize: 50 }) });
    const [slots, setSlots] = useState<MarketFeaturedSlotView[]>([]);
    useEffect(() => {
        if (featured.data) setSlots(featured.data.slots || []);
    }, [featured.data]);
    const listingOptions = (listings.data?.items || []).map((item) => ({ value: item.id, label: `${item.kind === "script" ? "剧本" : "成品剧"} · ${item.title}`, item }));
    const requestOptions = (requests.data?.items || []).map((item) => ({ value: item.id, label: item.title, item }));
    const save = useMutation({
        mutationFn: () => saveAdminMarketplaceFeatured(slots.map((slot, index) => ({ placement: slot.placement, itemKind: slot.itemKind, itemId: slot.itemId, sort: index }))),
        onSuccess: (data) => {
            message.success("精选配置已保存，用户端会立即读取新配置");
            setSlots(data.slots || []);
            void queryClient.invalidateQueries({ queryKey: ["admin-market-featured"] });
            void queryClient.invalidateQueries({ queryKey: ["marketplace-home"] });
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "保存失败"),
    });
    const upsert = (placement: string, itemKind: MarketFeaturedKind, itemId: string) => {
        setSlots((current) => {
            const rest = current.filter((slot) => slot.placement !== placement);
            if (!itemId) return rest;
            return [...rest, { placement, itemKind, itemId, sort: 0 }];
        });
    };
    const slotOf = (placement: string) => slots.find((slot) => slot.placement === placement);
    const gridSlots = slots.filter((slot) => slot.placement === "grid");
    return (
        <>
            <div className="grid gap-4 xl:grid-cols-2">
                <section className="rounded-[var(--r-lg)] border border-border p-4">
                    <h3 className="text-sm font-semibold">首屏一大两小</h3>
                    <div className="mt-3 space-y-3">
                        <div>
                            <div className="mb-1 text-xs text-foreground/60">主推成品剧（必须有样片）</div>
                            <Select
                                className="w-full"
                                allowClear
                                value={slotOf("hero")?.itemId}
                                options={listingOptions.filter((option) => option.item.kind === "drama" && option.item.previewUrl)}
                                placeholder="选择已审核且带样片的成品剧"
                                onChange={(value) => upsert("hero", "listing", value || "")}
                            />
                        </div>
                        <div>
                            <div className="mb-1 text-xs text-foreground/60">右列剧本</div>
                            <Select
                                className="w-full"
                                allowClear
                                value={slotOf("rail_script")?.itemId}
                                options={listingOptions.filter((option) => option.item.kind === "script")}
                                placeholder="选择已审核剧本"
                                onChange={(value) => upsert("rail_script", "listing", value || "")}
                            />
                        </div>
                        <div>
                            <div className="mb-1 text-xs text-foreground/60">右列制作需求</div>
                            <Select className="w-full" allowClear value={slotOf("rail_request")?.itemId} options={requestOptions} placeholder="选择已审核需求" onChange={(value) => upsert("rail_request", "request", value || "")} />
                        </div>
                    </div>
                </section>
                <section className="rounded-[var(--r-lg)] border border-border p-4">
                    <h3 className="text-sm font-semibold">下方精选网格</h3>
                    <Select
                        className="mt-3 w-full"
                        value=""
                        showSearch
                        placeholder="选择作品或需求加入网格"
                        options={[...listingOptions.map((option) => ({ value: `listing:${option.value}`, label: option.label })), ...requestOptions.map((option) => ({ value: `request:${option.value}`, label: `需求 · ${option.label}` }))]}
                        onChange={(value) => {
                            const [kind, id] = value.split(":");
                            upsert("grid", kind as MarketFeaturedKind, id);
                        }}
                    />
                    <div className="mt-3 space-y-2">
                        {gridSlots.map((slot, index) => (
                            <div key={`${slot.itemKind}-${slot.itemId}`} className="flex items-center justify-between gap-2 rounded-[var(--r-md)] border border-border px-3 py-2 text-xs">
                                <span className="truncate">
                                    {slot.itemKind === "listing" ? "作品" : "需求"} · {slot.title || slot.itemId}
                                </span>
                                <div className="flex shrink-0 gap-1">
                                    <Button size="small" disabled={index === 0} onClick={() => moveGrid(slot, -1, setSlots)}>
                                        上移
                                    </Button>
                                    <Button size="small" disabled={index === gridSlots.length - 1} onClick={() => moveGrid(slot, 1, setSlots)}>
                                        下移
                                    </Button>
                                    <Button size="small" danger onClick={() => setSlots((current) => current.filter((item) => item !== slot))}>
                                        移除
                                    </Button>
                                </div>
                            </div>
                        ))}
                        {!gridSlots.length ? <p className="text-xs text-foreground/55">未配置时用户端会按最新审核通过的顺序回退展示。</p> : null}
                    </div>
                </section>
            </div>
            {slots.some((slot) => slot.reason) ? (
                <div className="mt-3 rounded-[var(--r-md)] border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                    {slots
                        .filter((slot) => slot.reason)
                        .map((slot) => `${slot.title || slot.itemId}：${slot.reason}`)
                        .join("；")}
                </div>
            ) : null}
            <div className="mt-4 flex items-center gap-2">
                <Button type="primary" loading={save.isPending} onClick={() => save.mutate()}>
                    保存精选配置
                </Button>
                <Button
                    icon={<RefreshCw className="size-4" />}
                    onClick={() => {
                        void featured.refetch();
                        setSlots(featured.data?.slots || []);
                    }}
                >
                    刷新
                </Button>
                <span className="text-xs text-foreground/55">精选只允许已审核内容；失效条目会自动回退到最新合格内容。</span>
            </div>
        </>
    );
}

function moveGrid(slot: MarketFeaturedSlotView, direction: number, setSlots: React.Dispatch<React.SetStateAction<MarketFeaturedSlotView[]>>) {
    setSlots((current) => {
        const grids = current.filter((item) => item.placement === "grid");
        const index = grids.findIndex((item) => item.itemKind === slot.itemKind && item.itemId === slot.itemId);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= grids.length) return current;
        const reordered = [...grids];
        [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
        return [...current.filter((item) => item.placement !== "grid"), ...reordered];
    });
}

function OrdersTab() {
    const [q, setQ] = useState("");
    const [status, setStatus] = useState("");
    const [disputed, setDisputed] = useState(false);
    const [selected, setSelected] = useState<MarketOrderView | null>(null);
    const orders = useQuery({ queryKey: ["admin-market-orders", q, status, disputed], queryFn: () => getAdminMarketplaceOrders({ q, status, disputed, page: 1, pageSize: 50 }) });
    return (
        <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
                <Input prefix={<Search className="size-4 text-foreground/40" />} placeholder="订单号" className="w-56" value={q} onChange={(event) => setQ(event.target.value)} allowClear />
                <Select className="w-36" value={status} onChange={setStatus} options={[{ value: "", label: "全部状态" }, ...Object.entries(ORDER_STATUS).map(([value, label]) => ({ value, label }))]} />
                <Switch checked={disputed} onChange={setDisputed} checkedChildren="只看争议" unCheckedChildren="只看争议" />
            </div>
            <Table<MarketOrderView>
                rowKey="id"
                size="small"
                loading={orders.isLoading}
                dataSource={orders.data?.items || []}
                pagination={{ pageSize: 20, total: orders.data?.total, showSizeChanger: false }}
                columns={[
                    { title: "订单号", dataIndex: "orderNo", width: 180 },
                    { title: "标题", dataIndex: "title", ellipsis: true },
                    { title: "类别", dataIndex: "kind", width: 80, render: (value) => (value === "request" ? "制作" : "剧本") },
                    { title: "买卖方", width: 160, render: (_, record) => `${record.buyerName} → ${record.sellerName}` },
                    { title: "金额", dataIndex: "amountMicrocredits", width: 110, render: (value) => `${formatCredits(value)} 积分` },
                    { title: "状态", dataIndex: "status", width: 90, render: (value) => statusTag(value, ORDER_STATUS) },
                    { title: "创建时间", dataIndex: "createdAt", width: 170, render: time },
                    {
                        title: "操作",
                        width: 100,
                        render: (_, record) => (
                            <Button size="small" onClick={() => setSelected(record)}>
                                {record.status === "disputed" ? "处理争议" : "查看"}
                            </Button>
                        ),
                    },
                ]}
            />
            <AdminOrderDrawer order={selected} open={Boolean(selected)} onClose={() => setSelected(null)} />
        </>
    );
}

function LedgerTab() {
    const { message } = App.useApp();
    const [orderNo, setOrderNo] = useState("");
    const [status, setStatus] = useState("");
    const [grant, setGrant] = useState({ userId: "", amount: 0, reason: "" });
    const ledger = useQuery({ queryKey: ["admin-market-ledger", orderNo, status], queryFn: () => getAdminMarketplaceLedger({ orderNo, status, page: 1, pageSize: 50 }) });
    const grantMutation = useMutation({
        mutationFn: () => grantAdminMarketplaceCredits({ userId: grant.userId.trim(), amountMicrocredits: Math.round(grant.amount * 1_000_000), reason: grant.reason.trim() }),
        onSuccess: (data) => {
            message.success(data.granted ? "试点额度已发放并记录流水" : "该流水已存在，未重复发放");
            setGrant({ userId: "", amount: 0, reason: "" });
            void ledger.refetch();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "发放失败"),
    });
    const columns: ColumnsType<MarketLedgerView> = [
        { title: "订单号", dataIndex: "orderNo", width: 180, render: (value, record) => value || record.marketOrderId || "—" },
        { title: "账号", dataIndex: "userName", width: 120 },
        { title: "流水类型", dataIndex: "type", width: 130 },
        { title: "可用变动", dataIndex: "availableDeltaMicrocredits", width: 110, render: (value) => (value ? `${formatCredits(value)}` : "—") },
        { title: "冻结变动", dataIndex: "reservedDeltaMicrocredits", width: 110, render: (value) => (value ? `${formatCredits(value)}` : "—") },
        { title: "可用余额", dataIndex: "availableAfterMicrocredits", width: 110, render: (value) => formatCredits(value) },
        { title: "说明", dataIndex: "note", ellipsis: true },
        { title: "时间", dataIndex: "createdAt", width: 170, render: time },
    ];
    return (
        <>
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <div>
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                        <Input prefix={<Search className="size-4 text-foreground/40" />} placeholder="按订单号定位流水" className="w-56" value={orderNo} onChange={(event) => setOrderNo(event.target.value)} allowClear />
                        <Select className="w-36" value={status} onChange={setStatus} options={[{ value: "", label: "全部订单状态" }, ...Object.entries(ORDER_STATUS).map(([value, label]) => ({ value, label }))]} />
                        <Button icon={<RefreshCw className="size-4" />} onClick={() => void ledger.refetch()}>
                            刷新
                        </Button>
                    </div>
                    <Table<MarketLedgerView> rowKey="id" size="small" loading={ledger.isLoading} dataSource={ledger.data?.items || []} columns={columns} pagination={{ pageSize: 20, total: ledger.data?.total, showSizeChanger: false }} />
                </div>
                <section className="rounded-[var(--r-lg)] border border-border p-4">
                    <h3 className="flex items-center gap-2 text-sm font-semibold">
                        <ShieldCheck className="size-4" aria-hidden /> 发放内测试点额度
                    </h3>
                    <p className="mt-1 text-xs text-foreground/55">独立受权入口，带发放流水与原因；不能代替正常订单结算。</p>
                    <div className="market-form mt-3">
                        <Input placeholder="账号 ID" value={grant.userId} onChange={(event) => setGrant((current) => ({ ...current, userId: event.target.value }))} />
                        <InputNumber className="w-full" min={0} max={100} addonAfter="积分" value={grant.amount} onChange={(value) => setGrant((current) => ({ ...current, amount: Number(value) || 0 }))} />
                        <Input.TextArea rows={2} placeholder="发放原因（必填）" value={grant.reason} onChange={(event) => setGrant((current) => ({ ...current, reason: event.target.value }))} />
                        <Popconfirm title="确认发放试点额度？" description="会立即写入余额与可审计流水，不能撤销" onConfirm={() => grantMutation.mutate()}>
                            <Button type="primary" loading={grantMutation.isPending}>
                                发放额度
                            </Button>
                        </Popconfirm>
                    </div>
                </section>
            </div>
        </>
    );
}

export default function MarketplaceAdminPage() {
    const [tab, setTab] = useState<AdminMarketTab>("review");
    const policy = useQuery({ queryKey: ["admin-market-policy"], queryFn: getAdminMarketplacePolicy });
    const queryClient = useQueryClient();
    const { message } = App.useApp();
    const policyMutation = useMutation({
        mutationFn: (paused: boolean) => updateAdminMarketplacePolicy(paused),
        onSuccess: (data) => {
            message.success(data.paused ? "已暂停新交易" : "已重新开放市场");
            void queryClient.invalidateQueries({ queryKey: ["admin-market-policy"] });
            void queryClient.invalidateQueries({ queryKey: ["marketplace-policy"] });
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "更新失败"),
    });
    return (
        <AdminPageFrame
            title="交易市场"
            description="内容审核、首屏精选、订单争议与积分对账；服务端校验管理员权限与交易状态。"
            scroll
            actions={
                <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="text-foreground/60">新交易：{policy.data?.paused ? "已暂停" : "开放中"}</span>
                    <Popconfirm
                        title={policy.data?.paused ? "重新开放新交易？" : "暂停新交易？"}
                        description={policy.data?.paused ? "已有订单一直可继续履约与释放余额" : "暂停后不能发布、上架、申请或购买，已有订单仍可履约"}
                        onConfirm={() => policyMutation.mutate(!policy.data?.paused)}
                    >
                        <Button size="small" loading={policyMutation.isPending}>
                            {policy.data?.paused ? "重新开放" : "暂停新交易"}
                        </Button>
                    </Popconfirm>
                </div>
            }
        >
            <Tabs
                activeKey={tab}
                onChange={(key) => setTab(key as AdminMarketTab)}
                items={[
                    { key: "review", label: "内容审核", children: <ReviewTab /> },
                    { key: "featured", label: "市场精选", children: <FeaturedTab /> },
                    { key: "orders", label: "订单与争议", children: <OrdersTab /> },
                    { key: "ledger", label: "积分对账", children: <LedgerTab /> },
                ]}
            />
        </AdminPageFrame>
    );
}
