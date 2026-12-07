import { App, Button, Input, InputNumber, Segmented, Select } from "antd";
import { ArrowLeft, Eye, FileUp, Plus, Save, ShieldCheck, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useMutation, useQuery } from "@tanstack/react-query";

import { WorkspacePage } from "@/components/layout/workspace-page";
import { AppDrawer } from "@/components/ui/product/app-drawer";
import { scriptScopeSummary } from "@/lib/marketplace/script-import";
import { resourceFileUrl, uploadResourceFile } from "@/services/api/resources";
import {
    getMarketplaceListing,
    getMarketplaceRequest,
    previewMarketplaceScript,
    saveMarketplaceListing,
    saveMarketplaceRequest,
    type MarketListingInput,
    type MarketListingView,
    type MarketReferenceResource,
    type MarketRequestInput,
    type MarketRequestView,
    type ScriptBundle,
    type ScriptPublicSummary,
    type ScriptScope,
} from "@/services/api/marketplace";
import { MarketScriptReader } from "./script-reader";
import { CoverField } from "./cover-field";
import { ScriptDraftEditor, type ScriptDraft } from "./script-import-panel";
import "./marketplace.css";

const CATEGORY_OPTIONS = ["短剧整包制作", "分镜与拍摄", "剪辑与后期", "配音与音乐", "剧本改编", "角色形象设计"].map((value) => ({ value, label: value }));

function UploadButton({ label, accept, multiple = false, kindHint, onUploaded }: { label: string; accept: string; multiple?: boolean; kindHint: "image" | "video" | "file"; onUploaded: (items: MarketReferenceResource[]) => void }) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const upload = async (files: FileList | null) => {
        if (!files?.length) return;
        setBusy(true);
        try {
            const uploaded: MarketReferenceResource[] = [];
            for (const file of Array.from(files)) {
                const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : kindHint;
                const resource = await uploadResourceFile(file, kind, { fileName: file.name });
                uploaded.push({ resourceId: resource.id, kind });
            }
            onUploaded(uploaded);
        } catch (error) {
            throw error;
        } finally {
            setBusy(false);
            if (inputRef.current) inputRef.current.value = "";
        }
    };
    return (
        <>
            <input ref={inputRef} type="file" hidden accept={accept} multiple={multiple} onChange={(event) => void upload(event.target.files)} />
            <Button icon={<Upload className="size-4" />} loading={busy} onClick={() => inputRef.current?.click()}>
                {label}
            </Button>
        </>
    );
}

function ResourcePreview({ item, onRemove }: { item: MarketReferenceResource; onRemove?: () => void }) {
    return (
        <div className="market-upload-preview">
            {item.kind === "video" ? <video src={resourceFileUrl(item.resourceId)} muted preload="metadata" playsInline /> : item.kind === "image" ? <img src={resourceFileUrl(item.resourceId)} alt="" /> : <FileUp className="size-4" />}
            <span className="truncate">已上传</span>
            {onRemove ? (
                <Button type="text" size="small" aria-label="移除" onClick={onRemove}>
                    <X className="size-3.5" />
                </Button>
            ) : null}
        </div>
    );
}

function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: React.ReactNode }) {
    return (
        <label className="market-field">
            <span className="market-field-label">
                {label}
                {required ? <em>*</em> : null}
            </span>
            {children}
            {hint ? <span className="market-field-hint">{hint}</span> : null}
        </label>
    );
}

type ListingFormState = {
    kind: "script" | "drama";
    title: string;
    summary: string;
    coverId: string;
    previewId: string;
    sampleText: string;
    scriptContent: string;
    outlineContent: string;
    charactersContent: string;
    worldContent: string;
    rightsSource: string;
    proofIds: string[];
    price: number;
    territory: string;
    term: string;
    channels: string;
    adaptation: string;
    episodes: number;
    language: string;
    releaseStatus: string;
    regions: string;
    dramaChannels: string;
    scriptDraft?: ScriptDraft;
    scriptIssues: string[];
};

const DEFAULT_LISTING: ListingFormState = {
    kind: "script",
    title: "",
    summary: "",
    coverId: "",
    previewId: "",
    sampleText: "",
    scriptContent: "",
    outlineContent: "",
    charactersContent: "",
    worldContent: "",
    rightsSource: "",
    proofIds: [],
    price: 10_000_000,
    territory: "中国大陆",
    term: "3 年",
    channels: "短视频与网络剧平台",
    adaptation: "允许改编为短剧",
    episodes: 0,
    language: "中文普通话",
    releaseStatus: "未发行",
    regions: "",
    dramaChannels: "",
    scriptIssues: [],
};

type RequestFormState = {
    title: string;
    summary: string;
    category: string;
    deliverableSpec: string;
    durationDays: number;
    revisionScope: string;
    budget: number;
    confidentialNotes: string;
    references: MarketReferenceResource[];
};

const DEFAULT_REQUEST: RequestFormState = {
    title: "",
    summary: "",
    category: "短剧整包制作",
    deliverableSpec: "竖屏 9:16，成片 1 集，含分镜与剪辑",
    durationDays: 14,
    revisionScope: "交付后 2 次修改",
    budget: 30_000_000,
    confidentialNotes: "",
    references: [],
};

export function MarketplacePublishPage() {
    const { message, modal } = App.useApp();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const type = searchParams.get("type") === "request" ? "request" : "listing";
    const editId = searchParams.get("edit") || "";
    const initialKind = searchParams.get("kind") === "drama" ? "drama" : "script";
    const [listing, setListing] = useState<ListingFormState>({ ...DEFAULT_LISTING, kind: initialKind });
    const [request, setRequest] = useState<RequestFormState>(DEFAULT_REQUEST);
    const [prefilled, setPrefilled] = useState("");
    const [listingBaseline, setListingBaseline] = useState(() => JSON.stringify({ ...DEFAULT_LISTING, kind: initialKind }));
    const [scriptPreview, setScriptPreview] = useState<{ bundle: ScriptBundle; summary: ScriptPublicSummary } | null>(null);

    const listingQuery = useQuery({
        queryKey: ["marketplace-publish-listing", editId],
        queryFn: () => getMarketplaceListing(editId),
        enabled: type === "listing" && Boolean(editId),
    });
    const requestQuery = useQuery({
        queryKey: ["marketplace-publish-request", editId],
        queryFn: () => getMarketplaceRequest(editId),
        enabled: type === "request" && Boolean(editId),
    });
    if (listingQuery.data?.item && prefilled !== `listing:${editId}`) {
        const item = listingQuery.data.item as MarketListingView;
        setPrefilled(`listing:${editId}`);
        const nextListing: ListingFormState = {
            kind: item.kind,
            title: item.title,
            summary: item.summary,
            coverId: item.coverResourceId || "",
            previewId: item.previewResourceId || "",
            sampleText: item.sampleText || "",
            scriptContent: item.scriptContent || "",
            outlineContent: item.outlineContent || "",
            charactersContent: item.charactersContent || "",
            worldContent: item.worldContent || "",
            rightsSource: item.rightsSource || "",
            proofIds: (item.rightsProofs || []).map((proof) => proof.resourceId),
            price: item.priceMicrocredits,
            territory: item.licenseTerms.territory || "中国大陆",
            term: item.licenseTerms.term || "3 年",
            channels: item.licenseTerms.channels || "",
            adaptation: item.licenseTerms.adaptation || "",
            episodes: item.dramaMeta.episodes || 0,
            language: item.dramaMeta.language || "中文普通话",
            releaseStatus: item.dramaMeta.releaseStatus || "未发行",
            regions: (item.dramaMeta.regions || []).join("、"),
            dramaChannels: (item.dramaMeta.channels || []).join("、"),
            scriptDraft: item.scriptBundle && item.scriptScope ? { bundle: item.scriptBundle, scope: item.scriptScope } : undefined,
            scriptIssues: [],
        };
        setListing(nextListing);
        setListingBaseline(JSON.stringify(nextListing));
    }
    if (requestQuery.data?.item && prefilled !== `request:${editId}`) {
        const item = requestQuery.data.item as MarketRequestView;
        setPrefilled(`request:${editId}`);
        setRequest({
            title: item.title,
            summary: item.summary,
            category: item.category || "短剧整包制作",
            deliverableSpec: item.deliverableSpec,
            durationDays: item.durationDays,
            revisionScope: item.revisionScope,
            budget: item.budgetMicrocredits,
            confidentialNotes: "",
            references: item.referenceResources || [],
        });
    }

    const listingDirty = type === "listing" && JSON.stringify(listing) !== listingBaseline;
    useEffect(() => {
        if (!listingDirty) return;
        const handler = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", handler);
        return () => window.removeEventListener("beforeunload", handler);
    }, [listingDirty]);

    const previewScript = useMutation({
        mutationFn: () => {
            if (!listing.scriptDraft) throw new Error("请先上传或填写剧本");
            return previewMarketplaceScript({
                sourceName: listing.scriptDraft.bundle.sourceName,
                sourceHash: listing.scriptDraft.bundle.sourceHash,
                bundle: listing.scriptDraft.bundle,
                scope: listing.scriptDraft.scope,
            });
        },
        onSuccess: (data) => {
            const bundle = {
                ...data.bundle,
                characters: data.bundle.characters.map((item) => ({ ...item, imageUrl: item.imageResourceId ? resourceFileUrl(item.imageResourceId) : "" })),
                worldItems: data.bundle.worldItems.map((item) => ({ ...item, imageUrl: item.imageResourceId ? resourceFileUrl(item.imageResourceId) : "" })),
            };
            setScriptPreview({ bundle, summary: data.summary });
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "预览失败，请稍后重试"),
    });

    const saveListing = useMutation({
        mutationFn: ({ submit }: { submit: boolean }) => {
            const data: MarketListingInput = {
                kind: listing.kind,
                title: listing.title.trim(),
                summary: listing.summary.trim(),
                coverResourceId: listing.coverId,
                previewResourceId: listing.previewId,
                sampleText: listing.sampleText.trim(),
                scriptContent: listing.scriptContent,
                outlineContent: listing.outlineContent.trim(),
                charactersContent: listing.charactersContent.trim(),
                worldContent: listing.worldContent.trim(),
                rightsSource: listing.rightsSource.trim(),
                rightsProofResourceIds: listing.proofIds,
                priceMicrocredits: listing.price,
                licenseTerms: {
                    kind: listing.kind === "script" ? "non_exclusive" : "",
                    territory: listing.territory.trim(),
                    term: listing.term.trim(),
                    channels: listing.channels.trim(),
                    adaptation: listing.adaptation.trim(),
                    sublicense: false,
                },
                dramaMeta: {
                    episodes: listing.episodes,
                    language: listing.language.trim(),
                    releaseStatus: listing.releaseStatus.trim(),
                    regions: listing.regions
                        .split(/[、,，]/)
                        .map((item) => item.trim())
                        .filter(Boolean),
                    channels: listing.dramaChannels
                        .split(/[、,，]/)
                        .map((item) => item.trim())
                        .filter(Boolean),
                },
                scriptImport: listing.scriptDraft
                    ? {
                          sourceName: listing.scriptDraft.bundle.sourceName,
                          sourceHash: listing.scriptDraft.bundle.sourceHash,
                          bundle: listing.scriptDraft.bundle,
                          scope: listing.scriptDraft.scope,
                      }
                    : undefined,
                submit,
            };
            return saveMarketplaceListing(editId || undefined, data);
        },
        onSuccess: (result, variables) => {
            message.success(variables.submit ? "已提交审核，可在订单中心查看审核状态" : "草稿已保存");
            navigate(`/marketplace/orders?role=seller&listing=${encodeURIComponent(result.item.id)}`, { replace: true });
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "保存失败，已保留填写内容"),
    });

    const saveRequest = useMutation({
        mutationFn: ({ submit }: { submit: boolean }) => {
            const data: MarketRequestInput = {
                title: request.title.trim(),
                summary: request.summary.trim(),
                category: request.category,
                deliverableSpec: request.deliverableSpec.trim(),
                durationDays: request.durationDays,
                revisionScope: request.revisionScope.trim(),
                budgetMicrocredits: request.budget,
                referenceResources: request.references,
                confidentialNotes: request.confidentialNotes.trim(),
                submit,
            };
            return saveMarketplaceRequest(editId || undefined, data);
        },
        onSuccess: (result, variables) => {
            message.success(variables.submit ? "需求已提交审核" : "需求草稿已保存");
            navigate(`/marketplace/orders?role=buyer&request=${encodeURIComponent(result.item.id)}`, { replace: true });
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "保存失败，已保留填写内容"),
    });

    const requestSubmit = () => {
        if (type === "request") {
            saveRequest.mutate({ submit: true });
            return;
        }
        if (!listing.scriptDraft) {
            saveListing.mutate({ submit: true });
            return;
        }
        const counts = scriptScopeSummary(listing.scriptDraft.bundle, listing.scriptDraft.scope);
        const imageCount = counts.selectedCharacterImages + counts.selectedWorldImages;
        modal.confirm({
            title: "提交审核前确认公开范围",
            width: 520,
            content: (
                <div className="market-script-submit-summary">
                    <p>公开试读：{counts.selectedChapters === 0 ? "未选择任何章节" : `${counts.selectedChapters} 集正文（其中 ${counts.selectedFragments} 集为片段）`}</p>
                    <p>
                        公开资料：{counts.selectedOutlineEpisodes} 集大纲 · {counts.selectedCharacters} 个角色 · {counts.selectedWorldItems} 条世界设定 · {imageCount} 张配图
                    </p>
                    <p className="market-field-hint">{counts.selectedChapters === 0 ? "提交后买家只能看到封面与简介，购买前看不到正文；确定继续？" : "未勾选的内容和完整原文不会出现在公开接口，购买授权后才可读取。"}</p>
                </div>
            ),
            okText: "提交审核",
            cancelText: "再检查一下",
            onOk: () => saveListing.mutate({ submit: true }),
        });
    };

    const switchType = (next: "listing" | "request") => {
        const params = new URLSearchParams(searchParams);
        params.set("type", next);
        params.delete("edit");
        params.delete("kind");
        setSearchParams(params, { replace: true });
    };

    const activeSave = type === "listing" ? saveListing : saveRequest;
    const modeSwitch = (
        <Segmented
            size="large"
            value={type}
            onChange={(value) => switchType(value as "listing" | "request")}
            options={[
                { value: "request", label: "发布需求" },
                { value: "listing", label: "上架作品" },
            ]}
        />
    );

    return (
        <WorkspacePage className="market-shell">
            <header className="market-publish-head">
                <Link to="/marketplace" className="market-back-link">
                    <ArrowLeft className="size-4" aria-hidden /> 返回交易市场
                </Link>
                <div className="market-publish-title-block">
                    <h1 className="market-publish-title">{type === "listing" ? (editId ? "编辑作品" : "上架作品") : editId ? "编辑需求" : "发布需求"}</h1>
                    <p className="market-subtitle">{type === "listing" ? "按版本审核，已成交档案保留原条款和交付版本。" : "运营审核通过后进入接单大厅，选定接单人时冻结试点额度。"}</p>
                </div>
            </header>
            {type === "listing" ? (
                <div className="market-publish-layout">
                    <div className="market-publish-main">
                        <section className="market-panel">
                            <div className="market-panel-head">
                                <h2>基本信息</h2>
                                {modeSwitch}
                            </div>
                            <div className="market-fields">
                                {!editId ? (
                                    <Field label="作品类型" required>
                                        <Select
                                            value={listing.kind}
                                            onChange={(value) => setListing((current) => ({ ...current, kind: value }))}
                                            options={[
                                                { value: "script", label: "剧本 · 非独家积分授权" },
                                                { value: "drama", label: "成品剧 · 样片与发行询价" },
                                            ]}
                                        />
                                    </Field>
                                ) : null}
                                <Field label="作品名称" required>
                                    <Input maxLength={160} placeholder="例如 都市悬疑短剧《回声》" value={listing.title} onChange={(event) => setListing((current) => ({ ...current, title: event.target.value }))} />
                                </Field>
                                <Field label="作品简介" hint="题材、受众与一句话卖点，会展示在市场卡片和详情页。">
                                    <Input.TextArea
                                        rows={3}
                                        maxLength={1000}
                                        placeholder="例如：一段录音带牵出十年前的旧案，女主在 24 小时内必须找到真相。"
                                        value={listing.summary}
                                        onChange={(event) => setListing((current) => ({ ...current, summary: event.target.value }))}
                                    />
                                </Field>
                                <div className="market-field">
                                    <span className="market-field-label">
                                        封面<em>*</em>
                                    </span>
                                    <CoverField coverId={listing.coverId} onChange={(coverId) => setListing((current) => ({ ...current, coverId }))} disabled={activeSave.isPending} />
                                </div>
                            </div>
                        </section>
                        <section className="market-panel">
                            <div className="market-panel-head">
                                <h2>内容与交付</h2>
                            </div>
                            {listing.kind === "script" ? (
                                <>
                                    <ScriptDraftEditor draft={listing.scriptDraft} issues={listing.scriptIssues} onChange={(nextDraft, nextIssues) => setListing((current) => ({ ...current, scriptDraft: nextDraft, scriptIssues: nextIssues }))} />
                                    {!listing.scriptDraft ? (
                                        <div className="market-fields">
                                            <Field label="试读样章" hint="公开展示的片段；购买授权后才可读取完整正文。">
                                                <Input.TextArea rows={5} placeholder="选择一段不剧透结局的公开片段" value={listing.sampleText} onChange={(event) => setListing((current) => ({ ...current, sampleText: event.target.value }))} />
                                            </Field>
                                            <Field label="完整剧本正文" required hint="仅购买者与管理员可读；按「第一章」「第二章」分章时，阅读页会生成章节目录。">
                                                <Input.TextArea rows={12} placeholder="粘贴完整剧本正文" value={listing.scriptContent} onChange={(event) => setListing((current) => ({ ...current, scriptContent: event.target.value }))} />
                                            </Field>
                                            <Field label="故事大纲" hint="公开展示在阅读页的「大纲」页签。">
                                                <Input.TextArea rows={5} placeholder="按集或按阶段说明故事走向" value={listing.outlineContent} onChange={(event) => setListing((current) => ({ ...current, outlineContent: event.target.value }))} />
                                            </Field>
                                            <Field label="角色介绍" hint="公开展示在阅读页的「角色」页签。">
                                                <Input.TextArea rows={5} placeholder="主要角色、关系与人物弧光" value={listing.charactersContent} onChange={(event) => setListing((current) => ({ ...current, charactersContent: event.target.value }))} />
                                            </Field>
                                            <Field label="世界设定" hint="公开展示在阅读页的「世界设定」页签。">
                                                <Input.TextArea rows={5} placeholder="时代、地点、规则与视觉基调" value={listing.worldContent} onChange={(event) => setListing((current) => ({ ...current, worldContent: event.target.value }))} />
                                            </Field>
                                        </div>
                                    ) : (
                                        <p className="market-field-hint">结构化草稿已启用：保存时旧版正文/大纲/角色/世界字段会按当前结构化内容同步，购买者下载与导入仍可读取完整原文。</p>
                                    )}
                                </>
                            ) : (
                                <div className="market-fields">
                                    <div className="market-field">
                                        <span className="market-field-label">
                                            独立样片<em>*</em>
                                        </span>
                                        <div className="market-upload-row">
                                            <div>
                                                {listing.previewId ? (
                                                    <ResourcePreview item={{ resourceId: listing.previewId, kind: "video" }} onRemove={() => setListing((current) => ({ ...current, previewId: "" }))} />
                                                ) : (
                                                    <span className="market-field-hint">成品剧需提供可公开播放的独立样片。</span>
                                                )}
                                            </div>
                                            <UploadButton label="上传样片" accept="video/*" kindHint="video" onUploaded={(items) => items[0] && setListing((current) => ({ ...current, previewId: items[0].resourceId }))} />
                                        </div>
                                    </div>
                                    <div className="market-form-grid-2">
                                        <Field label="集数（集）">
                                            <InputNumber className="w-full" min={0} value={listing.episodes} onChange={(value) => setListing((current) => ({ ...current, episodes: Number(value) || 0 }))} />
                                        </Field>
                                        <Field label="语言">
                                            <Input placeholder="例如 中文普通话" value={listing.language} onChange={(event) => setListing((current) => ({ ...current, language: event.target.value }))} />
                                        </Field>
                                        <Field label="发行状态">
                                            <Input placeholder="例如 未发行 / 已网播" value={listing.releaseStatus} onChange={(event) => setListing((current) => ({ ...current, releaseStatus: event.target.value }))} />
                                        </Field>
                                        <Field label="可授权地区" hint="用「、」或逗号分隔。">
                                            <Input placeholder="例如 中国大陆、东南亚" value={listing.regions} onChange={(event) => setListing((current) => ({ ...current, regions: event.target.value }))} />
                                        </Field>
                                    </div>
                                    <Field label="可授权渠道" hint="用「、」或逗号分隔。">
                                        <Input placeholder="例如 短视频平台、网络剧平台" value={listing.dramaChannels} onChange={(event) => setListing((current) => ({ ...current, dramaChannels: event.target.value }))} />
                                    </Field>
                                </div>
                            )}
                        </section>
                        <section className="market-panel">
                            <div className="market-panel-head">
                                <h2>授权与权利</h2>
                            </div>
                            <div className="market-fields">
                                {listing.kind === "script" ? (
                                    <>
                                        <div className="market-form-grid-2">
                                            <Field label="授权积分价格（积分）" required>
                                                <InputNumber className="w-full" min={0} value={listing.price / 1_000_000} onChange={(value) => setListing((current) => ({ ...current, price: Math.max(0, Math.round((value || 0) * 1_000_000)) }))} />
                                            </Field>
                                            <Field label="授权地区">
                                                <Input placeholder="例如 中国大陆" value={listing.territory} onChange={(event) => setListing((current) => ({ ...current, territory: event.target.value }))} />
                                            </Field>
                                            <Field label="授权期限">
                                                <Input placeholder="例如 3 年" value={listing.term} onChange={(event) => setListing((current) => ({ ...current, term: event.target.value }))} />
                                            </Field>
                                            <Field label="渠道范围">
                                                <Input placeholder="例如 短视频与网络剧平台" value={listing.channels} onChange={(event) => setListing((current) => ({ ...current, channels: event.target.value }))} />
                                            </Field>
                                        </div>
                                        <Field label="改编范围">
                                            <Input placeholder="例如 允许改编为短剧" value={listing.adaptation} onChange={(event) => setListing((current) => ({ ...current, adaptation: event.target.value }))} />
                                        </Field>
                                        <p className="market-field-hint flex items-start gap-2">
                                            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                                            首版仅支持非独家授权；独家或买断需采用完整合同模板并由运营确认后开放。
                                        </p>
                                    </>
                                ) : (
                                    <p className="market-field-hint">成品剧首版通过站内询价与回复沟通发行授权，成交待业务确认后开放。</p>
                                )}
                                <Field label="权利来源" required hint="原创 / 已获改编授权 / 出品方自持。提交审核前必填。">
                                    <Input placeholder="例如 原创剧本，本人持有完整著作权" value={listing.rightsSource} onChange={(event) => setListing((current) => ({ ...current, rightsSource: event.target.value }))} />
                                </Field>
                                <div className="market-field">
                                    <span className="market-field-label">权利证明</span>
                                    <div className="flex flex-wrap items-center gap-2">
                                        {listing.proofIds.map((id) => (
                                            <span key={id} className="market-pill">
                                                已上传
                                                <X className="size-3 cursor-pointer" onClick={() => setListing((current) => ({ ...current, proofIds: current.proofIds.filter((proof) => proof !== id) }))} />
                                            </span>
                                        ))}
                                        <UploadButton
                                            label="上传证明材料"
                                            accept="image/*,application/pdf"
                                            multiple
                                            kindHint="file"
                                            onUploaded={(items) => setListing((current) => ({ ...current, proofIds: [...current.proofIds, ...items.map((item) => item.resourceId)] }))}
                                        />
                                    </div>
                                    <span className="market-field-hint">可选，仅管理员在审核时可见。</span>
                                </div>
                            </div>
                        </section>
                    </div>
                    <aside className="market-publish-side">
                        <section className="market-panel">
                            <div className="market-panel-head">
                                <h2>发布与结算</h2>
                            </div>
                            <ul className="market-publish-notes">
                                <li>提交后生成新版本并进入审核；已通过版本在待审期间继续对外展示。</li>
                                <li>剧本按非独家积分授权成交，购买者可在订单中下载完整正文并导入草稿。</li>
                                <li>旧成交订单保留原版本、原条款和原交付，不随新版本修改。</li>
                            </ul>
                        </section>
                    </aside>
                </div>
            ) : (
                <div className="market-publish-layout">
                    <div className="market-publish-main">
                        <section className="market-panel">
                            <div className="market-panel-head">
                                <h2>基本信息</h2>
                                {modeSwitch}
                            </div>
                            <div className="market-fields">
                                <Field label="需求标题" required>
                                    <Input maxLength={160} placeholder="例如 都市悬疑竖屏短剧整包制作" value={request.title} onChange={(event) => setRequest((current) => ({ ...current, title: event.target.value }))} />
                                </Field>
                                <Field label="需求说明" required hint="题材、集数与用途，会展示在接单大厅卡片。">
                                    <Input.TextArea rows={3} placeholder="例如：12 集竖屏短剧，每集 1 分钟，需要整包制作与后期。" value={request.summary} onChange={(event) => setRequest((current) => ({ ...current, summary: event.target.value }))} />
                                </Field>
                                <Field label="分类">
                                    <Select value={request.category} onChange={(value) => setRequest((current) => ({ ...current, category: value }))} options={CATEGORY_OPTIONS} />
                                </Field>
                            </div>
                        </section>
                        <section className="market-panel">
                            <div className="market-panel-head">
                                <h2>交付要求</h2>
                            </div>
                            <div className="market-fields">
                                <Field label="交付规格" required hint="画幅、时长、文件格式与成片数量。">
                                    <Input.TextArea rows={3} placeholder="例如 竖屏 9:16，成片 1 集，含分镜与剪辑" value={request.deliverableSpec} onChange={(event) => setRequest((current) => ({ ...current, deliverableSpec: event.target.value }))} />
                                </Field>
                                <div className="market-form-grid-2">
                                    <Field label="工期（天）" required>
                                        <InputNumber className="w-full" min={1} max={365} value={request.durationDays} onChange={(value) => setRequest((current) => ({ ...current, durationDays: Number(value) || 1 }))} />
                                    </Field>
                                    <Field label="预算（积分）" required>
                                        <InputNumber className="w-full" min={0} value={request.budget / 1_000_000} onChange={(value) => setRequest((current) => ({ ...current, budget: Math.max(0, Math.round((value || 0) * 1_000_000)) }))} />
                                    </Field>
                                </div>
                                <Field label="修改范围">
                                    <Input placeholder="例如 交付后 2 次修改" value={request.revisionScope} onChange={(event) => setRequest((current) => ({ ...current, revisionScope: event.target.value }))} />
                                </Field>
                            </div>
                        </section>
                        <section className="market-panel">
                            <div className="market-panel-head">
                                <h2>参考件</h2>
                            </div>
                            <div className="market-fields">
                                <div className="market-field">
                                    <span className="market-field-label">公开参考件</span>
                                    <div className="flex flex-wrap items-center gap-2">
                                        {request.references.map((item) => (
                                            <ResourcePreview key={item.resourceId} item={item} onRemove={() => setRequest((current) => ({ ...current, references: current.references.filter((ref) => ref.resourceId !== item.resourceId) }))} />
                                        ))}
                                        <UploadButton label="上传参考图 / 参考片" accept="image/*,video/*" multiple kindHint="image" onUploaded={(items) => setRequest((current) => ({ ...current, references: [...current.references, ...items] }))} />
                                    </div>
                                    <span className="market-field-hint">公开展示给所有创作者；没有参考件也可以发布。</span>
                                </div>
                                <Field label="保密附件说明" hint="仅你与管理员可见。">
                                    <Input.TextArea rows={3} placeholder="例如 剧本原稿、内部排期或素材链接" value={request.confidentialNotes} onChange={(event) => setRequest((current) => ({ ...current, confidentialNotes: event.target.value }))} />
                                </Field>
                            </div>
                        </section>
                    </div>
                    <aside className="market-publish-side">
                        <section className="market-panel">
                            <div className="market-panel-head">
                                <h2>发布与结算</h2>
                            </div>
                            <ul className="market-publish-notes">
                                <li>需求审核通过后进入接单大厅，创作者可提交接单申请。</li>
                                <li>你选定接单人时后端校验需求状态并冻结买方试点额度。</li>
                                <li>验收通过后同一事务结算给接单方；取消则原路释放。</li>
                            </ul>
                        </section>
                    </aside>
                </div>
            )}
            <footer className="market-publish-actions">
                <Button size="large" icon={<Save className="size-4" />} loading={activeSave.isPending} disabled={activeSave.isPending} onClick={() => activeSave.mutate({ submit: false })}>
                    保存草稿
                </Button>
                {type === "listing" && listing.kind === "script" && listing.scriptDraft ? (
                    <Button size="large" icon={<Eye className="size-4" />} loading={previewScript.isPending} disabled={previewScript.isPending || activeSave.isPending} onClick={() => previewScript.mutate()}>
                        买家视角预览
                    </Button>
                ) : null}
                <Button size="large" type="primary" icon={<Plus className="size-4" />} loading={activeSave.isPending} disabled={activeSave.isPending} onClick={requestSubmit}>
                    提交审核
                </Button>
            </footer>
            <p className="market-publish-footnote">提交后可在「我的订单 → 我发布的 / 我上架的」查看审核状态与退回原因。</p>
            <AppDrawer open={Boolean(scriptPreview)} onClose={() => setScriptPreview(null)} width="min(980px, 100vw)" title="买家视角预览" styles={{ body: { padding: 24 } }}>
                {scriptPreview ? (
                    <>
                        <p className="market-field-hint">
                            仅展示当前勾选公开的内容：{scriptPreview.bundle.chapters.length} 集正文 · {scriptPreview.bundle.outlineEpisodes.length} 集大纲 · {scriptPreview.bundle.characters.length} 个角色 · {scriptPreview.bundle.worldItems.length} 条设定
                            · 配图 {scriptPreview.summary.characterImages + scriptPreview.summary.worldImages} 张。关闭后返回编辑，筛选与选项保持不变。
                        </p>
                        <MarketScriptReader
                            data={{
                                kind: "script",
                                title: listing.title || listing.scriptDraft?.bundle.planning.scriptName || "未命名剧本",
                                summary: listing.summary,
                                coverUrl: listing.coverId ? resourceFileUrl(listing.coverId) : "",
                                sellerName: "你（卖家预览）",
                                priceMicrocredits: listing.price,
                                licenseTerms: {
                                    kind: "non_exclusive",
                                    territory: listing.territory,
                                    term: listing.term,
                                    channels: listing.channels,
                                    adaptation: listing.adaptation,
                                    sublicense: false,
                                },
                                dramaMeta: { episodes: listing.scriptDraft?.bundle.chapters.length || listing.episodes, language: listing.language, releaseStatus: listing.releaseStatus, regions: [], channels: [] },
                                scriptBundle: scriptPreview.bundle,
                            }}
                        />
                    </>
                ) : null}
            </AppDrawer>
        </WorkspacePage>
    );
}

export default MarketplacePublishPage;
