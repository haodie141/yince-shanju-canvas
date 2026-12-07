import { App, Button, Input, Popconfirm, Segmented, Skeleton, Tag } from "antd";
import { ArrowLeft, BookOpenText, CircleDollarSign, Download, FileText, RotateCcw, Store, Upload, X } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { WorkspacePage } from "@/components/layout/workspace-page";
import { AppDrawer } from "@/components/ui/product/app-drawer";
import { formatCredits } from "@/constant/credits";
import { uploadResourceFile } from "@/services/api/resources";
import {
    acceptMarketplaceOrder,
    cancelMarketplaceOrder,
    closeMarketplaceInquiry,
    deliverMarketplaceOrder,
    disputeMarketplaceOrder,
    getMarketplaceInquiries,
    getMarketplaceOrder,
    getMarketplaceOrders,
    getMarketplaceRequests,
    getMyMarketplaceListings,
    importMarketplaceLicense,
    marketplaceLicenseContentUrl,
    replyMarketplaceInquiry,
    reviseMarketplaceOrder,
    type MarketDeliveryKind,
    type MarketInquiryView,
    type MarketListingView,
    type MarketOrderView,
    type MarketReferenceResource,
    type MarketRequestView,
} from "@/services/api/marketplace";
import "./marketplace.css";

const STATUS_LABELS: Record<string, string> = {
    pending_delivery: "待交付",
    pending_acceptance: "待验收",
    revision: "待返修",
    completed: "已完成",
    cancelled: "已取消",
    disputed: "争议中",
    refunded: "已退款",
};
const LISTING_STATUS: Record<string, string> = {
    draft: "草稿",
    pending: "待审核",
    approved: "已上架",
    rejected: "已退回",
    offline: "已下架",
};
const REQUEST_STATUS: Record<string, string> = {
    draft: "草稿",
    pending: "待审核",
    approved: "接单中",
    rejected: "已退回",
    awarded: "已成交",
    closed: "已关闭",
};

function statusColor(status: string) {
    if (status === "completed" || status === "approved") return "green";
    if (status === "disputed" || status === "rejected") return "red";
    if (status === "cancelled" || status === "offline" || status === "refunded") return "default";
    return "gold";
}

function formatTime(value?: string) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { hour12: false });
}

function MarketUpload({ onUploaded }: { onUploaded: (items: MarketReferenceResource[]) => void }) {
    const [busy, setBusy] = useState(false);
    const { message } = App.useApp();
    return (
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-[var(--r-md)] border border-border px-3 py-1.5 text-xs hover:bg-surface-hover">
            <Upload className="size-3.5" aria-hidden />
            {busy ? "上传中…" : "上传交付文件"}
            <input
                type="file"
                hidden
                multiple
                onChange={async (event) => {
                    const files = event.target.files;
                    if (!files?.length) return;
                    setBusy(true);
                    try {
                        const items: MarketReferenceResource[] = [];
                        for (const file of Array.from(files)) {
                            const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "file";
                            const resource = await uploadResourceFile(file, kind, { fileName: file.name });
                            items.push({ resourceId: resource.id, kind });
                        }
                        onUploaded(items);
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : "上传失败");
                    } finally {
                        setBusy(false);
                        event.target.value = "";
                    }
                }}
            />
        </label>
    );
}

function Timeline({ order }: { order: MarketOrderView }) {
    const entries = [
        { label: "创建订单", time: order.createdAt },
        { label: "发起返修", time: order.updatedAt && order.revisionNote ? order.updatedAt : undefined },
        { label: `争议：${order.disputeReason || ""}`, time: order.disputeReason ? order.updatedAt : undefined },
        { label: order.resolutionAction ? (order.resolutionAction === "settle" ? "管理员结算" : "管理员退款") : "", time: order.resolutionNote ? order.updatedAt : undefined },
    ].filter((entry) => entry.label && entry.time);
    return (
        <div className="market-timeline">
            {entries.map((entry) => (
                <div key={`${entry.label}-${entry.time}`} className="market-timeline-item">
                    <time>{formatTime(entry.time)}</time>
                    {entry.label}
                </div>
            ))}
        </div>
    );
}

function OrderDrawer({ orderId, open, onClose }: { orderId: string; open: boolean; onClose: () => void }) {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const [delivery, setDelivery] = useState<{ kind: MarketDeliveryKind; note: string; content: string; resources: MarketReferenceResource[] }>({ kind: "text", note: "", content: "", resources: [] });
    const [revision, setRevision] = useState("");
    const [dispute, setDispute] = useState("");
    const [actionPanel, setActionPanel] = useState<"" | "deliver" | "revision" | "dispute">("");
    const { data, isLoading } = useQuery({ queryKey: ["marketplace-order", orderId], queryFn: () => getMarketplaceOrder(orderId), enabled: open && Boolean(orderId) });
    const order = data?.item;
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["marketplace-order", orderId] });
        void queryClient.invalidateQueries({ queryKey: ["marketplace-orders"] });
        void queryClient.invalidateQueries({ queryKey: ["marketplace-home"] });
    };
    const deliver = useMutation({
        mutationFn: () => deliverMarketplaceOrder(orderId, delivery),
        onSuccess: () => {
            message.success("交付已提交，等待买方验收");
            setActionPanel("");
            setDelivery({ kind: "text", note: "", content: "", resources: [] });
            refresh();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "交付失败"),
    });
    const accept = useMutation({
        mutationFn: () => acceptMarketplaceOrder(orderId),
        onSuccess: () => {
            message.success("已验收，冻结积分已结算给接单方");
            refresh();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "验收失败"),
    });
    const revise = useMutation({
        mutationFn: () => reviseMarketplaceOrder(orderId, revision),
        onSuccess: () => {
            message.success("已发起返修，等待接单方重新提交");
            setActionPanel("");
            setRevision("");
            refresh();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "返修失败"),
    });
    const cancel = useMutation({
        mutationFn: () => cancelMarketplaceOrder(orderId, "买方取消"),
        onSuccess: () => {
            message.success("订单已取消，冻结积分已原路释放");
            refresh();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "取消失败"),
    });
    const disputeOrder = useMutation({
        mutationFn: () => disputeMarketplaceOrder(orderId, dispute),
        onSuccess: () => {
            message.success("已进入争议，等待管理员处理");
            setActionPanel("");
            setDispute("");
            refresh();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "发起争议失败"),
    });
    const importLicense = useMutation({
        mutationFn: (licenseId: string) => importMarketplaceLicense(licenseId),
        onSuccess: () => {
            message.success("已导入买方私有短剧草稿");
            refresh();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "导入失败"),
    });
    return (
        <AppDrawer open={open} onClose={onClose} width={760} title={order ? `${order.orderNo} · ${order.title}` : "订单详情"}>
            {isLoading ? <Skeleton active /> : null}
            {order ? (
                <div className="market-detail">
                    <div className="flex flex-wrap items-center gap-2">
                        <Tag color={statusColor(order.status)}>{STATUS_LABELS[order.status] || order.status}</Tag>
                        <span className="market-pill">{order.kind === "request" ? "制作接单" : "剧本授权"}</span>
                        <span className="market-pill">{order.buyerName} → {order.sellerName}</span>
                        <span className="market-pill">{formatCredits(order.amountMicrocredits)} 积分</span>
                    </div>
                    {order.revisionNote ? <div className="rounded-[var(--r-md)] border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">返修要求：{order.revisionNote}</div> : null}
                    {order.disputeReason ? <div className="rounded-[var(--r-md)] border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">争议原因：{order.disputeReason}</div> : null}
                    {order.resolutionNote ? <div className="rounded-[var(--r-md)] border border-border p-3 text-xs text-foreground/70">处理结果：{order.resolutionAction === "settle" ? "结算" : "退回"} · {order.resolutionNote}</div> : null}
                    <Timeline order={order} />
                    <section className="space-y-2">
                        <h3 className="flex items-center gap-2 text-sm font-semibold">
                            <FileText className="size-4" aria-hidden /> 交付版本（{order.deliveries.length}）
                        </h3>
                        {order.deliveries.length === 0 ? <p className="text-xs text-foreground/55">接单方还没有提交交付。</p> : null}
                        {order.deliveries.map((item) => (
                            <div key={item.id} className="rounded-[var(--r-md)] border border-border p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <strong className="text-sm">V{item.version} · {item.kind === "text" ? "文字说明" : item.kind === "file" ? "文件交付" : "项目交付"}</strong>
                                    <span className="text-xs text-foreground/50">{formatTime(item.createdAt)}</span>
                                </div>
                                {item.note ? <p className="mt-2 text-xs text-foreground/65">{item.note}</p> : null}
                                {item.content ? <div className="market-sample mt-2">{item.content}</div> : null}
                                {item.resources?.length ? (
                                    <div className="mt-2 flex flex-wrap gap-2">
                                        {item.resources.map((resource) => (
                                            <a key={resource.resourceId} href={resource.url} target="_blank" rel="noreferrer" className="market-pill">
                                                <Download className="size-3" aria-hidden /> 下载交付文件
                                            </a>
                                        ))}
                                    </div>
                                ) : null}
                            </div>
                        ))}
                    </section>
                    {order.license ? (
                        <section className="space-y-3 rounded-[var(--r-md)] border border-border p-3">
                            <h3 className="flex items-center gap-2 text-sm font-semibold">
                                <BookOpenText className="size-4" aria-hidden /> 授权凭证
                            </h3>
                            <p className="text-xs text-foreground/60">
                                {order.license.title} · {order.license.terms.kind === "non_exclusive" ? "非独家" : order.license.terms.kind} · {order.license.terms.territory} · {order.license.terms.term}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                                <Button icon={<Download className="size-4" />} href={marketplaceLicenseContentUrl(order.license.id)}>
                                    下载完整剧本
                                </Button>
                                {order.canImport ? (
                                    <Button type="primary" loading={importLicense.isPending} onClick={() => importLicense.mutate(order.license!.id)}>
                                        导入短剧草稿
                                    </Button>
                                ) : order.license.importProjectId ? (
                                    <Link to={`/projects/${encodeURIComponent(order.license.importProjectId)}`}>
                                        <Button>打开已导入草稿</Button>
                                    </Link>
                                ) : null}
                            </div>
                        </section>
                    ) : null}
                    <section className="flex flex-wrap gap-2 border-t border-border pt-4">
                        {order.canDeliver ? <Button type="primary" icon={<Upload className="size-4" />} onClick={() => setActionPanel("deliver")}>提交交付</Button> : null}
                        {order.canAccept ? <Button type="primary" onClick={() => accept.mutate()} loading={accept.isPending}>确认验收并结算</Button> : null}
                        {order.canRevise ? <Button onClick={() => setActionPanel("revision")}>提出返修</Button> : null}
                        {order.canDispute ? <Button danger onClick={() => setActionPanel("dispute")}>发起争议</Button> : null}
                        {order.canCancel ? (
                            <Popconfirm title="取消订单并释放冻结积分？" description="取消后订单状态会更新，双方无法继续按原交付履约。" onConfirm={() => cancel.mutate()}>
                                <Button type="text">取消订单</Button>
                            </Popconfirm>
                        ) : null}
                        {order.canResolve ? <span className="text-xs text-foreground/55">争议订单请在管理后台「交易市场 → 订单与争议」处理。</span> : null}
                    </section>
                    {actionPanel === "deliver" ? (
                        <div className="market-form rounded-[var(--r-md)] border border-border p-3">
                            <Segmented value={delivery.kind} onChange={(value) => setDelivery((current) => ({ ...current, kind: value as MarketDeliveryKind }))} options={[{ value: "text", label: "文字 / 链接" }, { value: "file", label: "文件交付" }]} />
                            <Input placeholder="交付说明" value={delivery.note} onChange={(event) => setDelivery((current) => ({ ...current, note: event.target.value }))} />
                            <Input.TextArea rows={6} placeholder="交付内容、下载链接或项目说明" value={delivery.content} onChange={(event) => setDelivery((current) => ({ ...current, content: event.target.value }))} />
                            <div className="flex flex-wrap items-center gap-2">
                                <MarketUpload onUploaded={(items) => setDelivery((current) => ({ ...current, resources: [...current.resources, ...items] }))} />
                                {delivery.resources.map((item) => (
                                    <span key={item.resourceId} className="market-pill">
                                        已上传
                                        <X className="size-3 cursor-pointer" onClick={() => setDelivery((current) => ({ ...current, resources: current.resources.filter((resource) => resource.resourceId !== item.resourceId) }))} />
                                    </span>
                                ))}
                            </div>
                            <Button type="primary" loading={deliver.isPending} onClick={() => deliver.mutate()}>
                                提交新版本
                            </Button>
                        </div>
                    ) : null}
                    {actionPanel === "revision" ? (
                        <div className="market-form rounded-[var(--r-md)] border border-border p-3">
                            <Input.TextArea rows={4} placeholder="请说明需要返修的具体问题" value={revision} onChange={(event) => setRevision(event.target.value)} />
                            <Button type="primary" loading={revise.isPending} onClick={() => revise.mutate()}>
                                提交返修要求
                            </Button>
                        </div>
                    ) : null}
                    {actionPanel === "dispute" ? (
                        <div className="market-form rounded-[var(--r-md)] border border-border p-3">
                            <Input.TextArea rows={4} placeholder="请说明争议原因和期望的处理方式" value={dispute} onChange={(event) => setDispute(event.target.value)} />
                            <Button danger loading={disputeOrder.isPending} onClick={() => disputeOrder.mutate()}>
                                提交争议
                            </Button>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </AppDrawer>
    );
}

function InquiryList({ items, onChanged }: { items: MarketInquiryView[]; onChanged: () => void }) {
    const { message } = App.useApp();
    const [reply, setReply] = useState<Record<string, string>>({});
    const replyMutation = useMutation({
        mutationFn: (id: string) => replyMarketplaceInquiry(id, reply[id] || ""),
        onSuccess: () => {
            message.success("回复已发送");
            onChanged();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "回复失败"),
    });
    const closeMutation = useMutation({
        mutationFn: (id: string) => closeMarketplaceInquiry(id),
        onSuccess: () => {
            message.success("询价已关闭");
            onChanged();
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "关闭失败"),
    });
    if (!items.length) return <div className="market-empty"><strong>还没有询价</strong><span className="text-xs">成品剧详情页可以直接向卖方发起询价。</span></div>;
    return (
        <div className="market-order-list">
            {items.map((item) => (
                <div key={item.id} className="market-order-card">
                    <div>
                        <div className="market-order-title">
                            <span>{item.listingTitle || "成品剧询价"}</span>
                            <Tag>{item.status === "open" ? "待回复" : item.status === "replied" ? "已回复" : "已关闭"}</Tag>
                        </div>
                        <div className="market-order-meta">
                            <span>{item.buyerName} → {item.sellerName}</span>
                            <span>{[item.region, item.purpose, item.timeRange].filter(Boolean).join(" · ")}</span>
                        </div>
                        <p className="mt-2 text-xs leading-5 text-foreground/65">{item.message}</p>
                        {item.reply ? <p className="mt-2 rounded-[var(--r-sm)] bg-foreground/[.04] p-2 text-xs leading-5">卖方回复：{item.reply}</p> : null}
                        {item.canReply ? (
                            <div className="mt-2 flex flex-wrap gap-2">
                                <Input className="min-w-52 flex-1" placeholder="回复买方" value={reply[item.id] || ""} onChange={(event) => setReply((current) => ({ ...current, [item.id]: event.target.value }))} />
                                <Button type="primary" loading={replyMutation.isPending} onClick={() => replyMutation.mutate(item.id)}>回复</Button>
                            </div>
                        ) : null}
                    </div>
                    <div className="flex flex-col items-end gap-2">
                        {item.canClose ? <Button size="small" loading={closeMutation.isPending} onClick={() => closeMutation.mutate(item.id)}>关闭</Button> : null}
                    </div>
                </div>
            ))}
        </div>
    );
}

export default function MarketplaceOrdersPage() {
    const [searchParams, setSearchParams] = useSearchParams();
    const view = searchParams.get("view") || "orders";
    const role = (searchParams.get("role") || "all") as "all" | "buyer" | "seller";
    const orderId = searchParams.get("order") || "";
    const orders = useQuery({ queryKey: ["marketplace-orders", role], queryFn: () => getMarketplaceOrders({ role, page: 1, pageSize: 50 }), enabled: view === "orders" });
    const listings = useQuery({ queryKey: ["marketplace-my-listings"], queryFn: getMyMarketplaceListings, enabled: view === "listings" });
    const requests = useQuery({ queryKey: ["marketplace-my-requests"], queryFn: () => getMarketplaceRequests({ mine: true, page: 1, pageSize: 50 }), enabled: view === "requests" });
    const inquiries = useQuery({ queryKey: ["marketplace-inquiries", "all"], queryFn: () => getMarketplaceInquiries(), enabled: view === "inquiries" });
    const { message } = App.useApp();
    const [refreshKey, setRefreshKey] = useState(0);
    const patch = (updates: Record<string, string>) => {
        const next = new URLSearchParams(searchParams);
        for (const [key, value] of Object.entries(updates)) {
            if (value) next.set(key, value);
            else next.delete(key);
        }
        setSearchParams(next, { replace: true });
    };
    const listingItems = listings.data?.items || [];
    const requestItems = requests.data?.items || [];
    return (
        <WorkspacePage className="market-shell">
            <div className="market-topbar">
                <div>
                    <Link to="/marketplace" className="inline-flex items-center gap-1 text-sm text-foreground/60 hover:text-foreground">
                        <ArrowLeft className="size-4" aria-hidden /> 返回交易市场
                    </Link>
                    <h1 className="market-title mt-2">我的订单</h1>
                    <p className="market-subtitle">制作接单、剧本授权、上架作品与成品询价统一在这里查看。</p>
                </div>
                <div className="market-actions">
                    <Link to="/marketplace/publish?type=request"><Button type="primary">发布需求</Button></Link>
                    <Link to="/marketplace/publish?type=listing"><Button>上架作品</Button></Link>
                </div>
            </div>
            <div className="market-tabs" role="tablist" aria-label="我的交易视图">
                {[
                    { key: "orders", label: "订单" },
                    { key: "listings", label: "我上架的" },
                    { key: "requests", label: "我发布的" },
                    { key: "inquiries", label: "成品询价" },
                ].map((item) => (
                    <button key={item.key} type="button" role="tab" aria-selected={view === item.key} className="market-tab" onClick={() => patch({ view: item.key })}>
                        {item.label}
                    </button>
                ))}
            </div>
            {view === "orders" ? (
                <>
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                        <Segmented
                            value={role}
                            onChange={(value) => patch({ role: value as string })}
                            options={[
                                { value: "all", label: "全部" },
                                { value: "buyer", label: "我买的 / 我发的" },
                                { value: "seller", label: "我接的" },
                            ]}
                        />
                    </div>
                    {orders.isLoading ? <Skeleton active /> : null}
                    <div className="market-order-list">
                        {(orders.data?.items || []).map((order) => (
                            <div key={order.id} className="market-order-card">
                                <div>
                                    <div className="market-order-title">
                                        <span>{order.title || order.orderNo}</span>
                                        <Tag color={statusColor(order.status)}>{STATUS_LABELS[order.status] || order.status}</Tag>
                                        <span className="market-pill">{order.kind === "request" ? "制作接单" : "剧本授权"}</span>
                                    </div>
                                    <div className="market-order-meta">
                                        <span>订单号 {order.orderNo}</span>
                                        <span>{order.buyerName} → {order.sellerName}</span>
                                        <span>交付 {order.deliveries.length} 个版本</span>
                                        <span>{formatTime(order.createdAt)}</span>
                                    </div>
                                </div>
                                <div className="flex flex-col items-end gap-2">
                                    <span className="market-order-amount">{formatCredits(order.amountMicrocredits)} 积分</span>
                                    <Button onClick={() => patch({ order: order.id })}>查看订单</Button>
                                </div>
                            </div>
                        ))}
                    </div>
                    {!orders.isLoading && !(orders.data?.items || []).length ? <div className="market-empty mt-3"><strong>还没有订单</strong><span className="text-xs">发布需求、申请接单或购买剧本后，订单会出现在这里。</span></div> : null}
                </>
            ) : null}
            {view === "listings" ? (
                listings.isLoading ? <Skeleton active /> : (
                    <div className="market-order-list">
                        {listingItems.map((item: MarketListingView) => (
                            <div key={item.id} className="market-order-card">
                                <div>
                                    <div className="market-order-title">
                                        <span>{item.title}</span>
                                        <Tag color={statusColor(item.status)}>{LISTING_STATUS[item.status] || item.status}</Tag>
                                        <span className="market-pill">{item.kind === "script" ? "剧本" : "成品剧"}</span>
                                    </div>
                                    <div className="market-order-meta">
                                        <span>V{item.version}</span>
                                        <span>{item.kind === "script" ? `${formatCredits(item.priceMicrocredits)} 积分` : "发行询价"}</span>
                                        <span>{formatTime(item.updatedAt)}</span>
                                    </div>
                                    {item.reviewNote ? <p className="mt-2 text-xs text-red-600 dark:text-red-400">审核意见：{item.reviewNote}</p> : null}
                                </div>
                                <div className="flex gap-2">
                                    {item.canEdit ? (
                                        <Link to={`/marketplace/publish?type=listing&edit=${encodeURIComponent(item.id)}&kind=${item.kind}`}>
                                            <Button>继续编辑</Button>
                                        </Link>
                                    ) : null}
                                    <Link to={`/marketplace?q=${encodeURIComponent(item.title)}`}>
                                        <Button type="text">查看市场</Button>
                                    </Link>
                                </div>
                            </div>
                        ))}
                        {!listingItems.length ? <div className="market-empty"><strong>还没有上架作品</strong><span className="text-xs">提交审核通过后会进入剧本市场或成品剧。</span></div> : null}
                    </div>
                )
            ) : null}
            {view === "requests" ? (
                requests.isLoading ? <Skeleton active /> : (
                    <div className="market-order-list">
                        {requestItems.map((item: MarketRequestView) => (
                            <div key={item.id} className="market-order-card">
                                <div>
                                    <div className="market-order-title">
                                        <span>{item.title}</span>
                                        <Tag color={statusColor(item.status)}>{REQUEST_STATUS[item.status] || item.status}</Tag>
                                        <span className="market-pill">{item.applicationCount} 个申请</span>
                                    </div>
                                    <div className="market-order-meta">
                                        <span>预算 {formatCredits(item.budgetMicrocredits)} 积分</span>
                                        <span>工期 {item.durationDays} 天</span>
                                        <span>{formatTime(item.createdAt)}</span>
                                    </div>
                                    {item.reviewNote ? <p className="mt-2 text-xs text-red-600 dark:text-red-400">审核意见：{item.reviewNote}</p> : null}
                                </div>
                                <div className="flex gap-2">
                                    {item.canEdit ? (
                                        <Link to={`/marketplace/publish?type=request&edit=${encodeURIComponent(item.id)}`}>
                                            <Button>继续编辑</Button>
                                        </Link>
                                    ) : null}
                                    <Button onClick={() => window.location.assign(`/marketplace?tab=requests&q=${encodeURIComponent(item.title)}`)}>查看大厅</Button>
                                </div>
                            </div>
                        ))}
                        {!requestItems.length ? <div className="market-empty"><strong>还没有发布需求</strong><span className="text-xs">发布并审核通过后会进入接单大厅。</span></div> : null}
                    </div>
                )
            ) : null}
            {view === "inquiries" ? (
                inquiries.isLoading ? <Skeleton active /> : <InquiryList items={inquiries.data?.items || []} onChanged={() => void inquiries.refetch()} />
            ) : null}
            <OrderDrawer orderId={orderId} open={Boolean(orderId)} onClose={() => patch({ order: "" })} />
            {refreshKey ? null : null}
        </WorkspacePage>
    );
}
