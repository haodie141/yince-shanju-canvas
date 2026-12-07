import { compactApiParams, http } from "@/services/api/request";
import type { ScriptBundle, ScriptImportSummary, ScriptPublicSummary, ScriptScope } from "@/lib/marketplace/script-import";

export type { ScriptBundle, ScriptChapter, ScriptChapterSelection, ScriptImportSummary, ScriptPublicSummary, ScriptScope, ScriptShot, ScriptWorldItem, ScriptWorldKind } from "@/lib/marketplace/script-import";

export type MarketScriptImportInput = {
    sourceName: string;
    sourceHash: string;
    bundle: ScriptBundle;
    scope: ScriptScope;
};

export type MarketListingKind = "script" | "drama";
export type MarketListingStatus = "draft" | "pending" | "approved" | "rejected" | "offline";
export type MarketRequestStatus = "draft" | "pending" | "approved" | "rejected" | "awarded" | "closed";
export type MarketApplicationStatus = "pending" | "selected" | "rejected" | "withdrawn";
export type MarketOrderKind = "request" | "script" | "drama";
export type MarketOrderStatus = "pending_delivery" | "pending_acceptance" | "revision" | "completed" | "cancelled" | "disputed" | "refunded";
export type MarketDeliveryKind = "text" | "file" | "project";
export type MarketInquiryStatus = "open" | "replied" | "closed";
export type MarketFeaturedKind = "listing" | "request";

export type MarketLicenseTerms = {
    kind: string;
    territory: string;
    term: string;
    channels: string;
    adaptation: string;
    sublicense: boolean;
};

export type MarketDramaMeta = {
    episodes: number;
    language: string;
    releaseStatus: string;
    regions: string[];
    channels: string[];
};

export type MarketReferenceResource = {
    resourceId: string;
    kind: string;
    url?: string;
};

export type MarketListingView = {
    id: string;
    sellerId: string;
    sellerName: string;
    kind: MarketListingKind;
    status: MarketListingStatus;
    title: string;
    summary: string;
    coverUrl?: string;
    previewUrl?: string;
    coverResourceId?: string;
    previewResourceId?: string;
    priceMicrocredits: number;
    licenseKind: string;
    licenseTerms: MarketLicenseTerms;
    dramaMeta: MarketDramaMeta;
    sampleText?: string;
    scriptContent?: string;
    outlineContent?: string;
    charactersContent?: string;
    worldContent?: string;
    scriptBundle?: ScriptBundle;
    scriptScope?: ScriptScope;
    scriptSummary?: ScriptImportSummary;
    scriptPublicSummary?: ScriptPublicSummary;
    scriptReadingVersion?: number;
    rightsSource?: string;
    rightsProofs?: MarketReferenceResource[];
    sampleAvailable: boolean;
    previewAvailable: boolean;
    version: number;
    versionId?: string;
    reviewNote?: string;
    createdAt: string;
    updatedAt: string;
    mine: boolean;
    canEdit: boolean;
    licensed: boolean;
    licenseId?: string;
    orderId?: string;
};

export type MarketRequestView = {
    id: string;
    buyerId: string;
    buyerName: string;
    status: MarketRequestStatus;
    version: number;
    title: string;
    summary: string;
    category: string;
    deliverableSpec: string;
    durationDays: number;
    revisionScope: string;
    budgetMicrocredits: number;
    referenceResources: MarketReferenceResource[];
    reviewNote?: string;
    myApplication?: MarketApplicationView;
    applicationCount: number;
    selectedOrderId?: string;
    createdAt: string;
    updatedAt: string;
    mine: boolean;
    canApply: boolean;
    canEdit: boolean;
};

export type MarketApplicationView = {
    id: string;
    requestId: string;
    sellerId: string;
    sellerName?: string;
    message: string;
    status: MarketApplicationStatus;
    createdAt: string;
};

export type MarketDeliveryView = {
    id: string;
    version: number;
    kind: MarketDeliveryKind;
    note: string;
    content?: string;
    resources: MarketReferenceResource[];
    createdAt: string;
};

export type MarketLicenseView = {
    id: string;
    orderId: string;
    listingId: string;
    listingVersionId: string;
    title: string;
    terms: MarketLicenseTerms;
    importProjectId?: string;
    importedAt?: string;
    createdAt: string;
};

export type MarketOrderView = {
    id: string;
    orderNo: string;
    kind: MarketOrderKind;
    status: MarketOrderStatus;
    buyerId: string;
    buyerName: string;
    sellerId: string;
    sellerName: string;
    title: string;
    amountMicrocredits: number;
    snapshot: Record<string, unknown>;
    deliveries: MarketDeliveryView[];
    license?: MarketLicenseView;
    deliveryCount: number;
    revisionNote?: string;
    disputeReason?: string;
    resolutionAction?: string;
    resolutionNote?: string;
    createdAt: string;
    updatedAt: string;
    canDeliver: boolean;
    canAccept: boolean;
    canRevise: boolean;
    canDispute: boolean;
    canCancel: boolean;
    canResolve: boolean;
    canImport: boolean;
};

export type MarketInquiryView = {
    id: string;
    listingId: string;
    listingTitle: string;
    buyerId: string;
    buyerName: string;
    sellerId: string;
    sellerName: string;
    region: string;
    purpose: string;
    timeRange: string;
    message: string;
    status: MarketInquiryStatus;
    reply?: string;
    repliedAt?: string;
    createdAt: string;
    mine: boolean;
    canReply: boolean;
    canClose: boolean;
};

export type MarketHomeView = {
    hero?: MarketListingView;
    script?: MarketListingView;
    request?: MarketRequestView;
    grid: MarketListingView[];
    requests: MarketRequestView[];
    configured: boolean;
};

export type MarketPolicy = { paused: boolean; updatedBy?: string; updatedAt?: string };

export type MarketListingInput = {
    kind: MarketListingKind;
    title: string;
    summary: string;
    coverResourceId: string;
    previewResourceId: string;
    sampleText: string;
    scriptContent: string;
    outlineContent: string;
    charactersContent: string;
    worldContent: string;
    scriptImport?: MarketScriptImportInput;
    rightsSource: string;
    rightsProofResourceIds: string[];
    priceMicrocredits: number;
    licenseTerms: MarketLicenseTerms;
    dramaMeta: MarketDramaMeta;
    submit: boolean;
};

export type MarketRequestInput = {
    title: string;
    summary: string;
    category: string;
    deliverableSpec: string;
    durationDays: number;
    revisionScope: string;
    budgetMicrocredits: number;
    referenceResources: MarketReferenceResource[];
    confidentialNotes: string;
    submit: boolean;
};

export type MarketApplicationInput = { message: string; portfolioResources: MarketReferenceResource[] };
export type MarketDeliveryInput = { kind: MarketDeliveryKind; note: string; content: string; resources: MarketReferenceResource[] };
export type MarketInquiryInput = { region: string; purpose: string; timeRange: string; message: string };

export type MarketListResponse<T> = { items: T[]; total: number; page: number; pageSize: number };

export const getMarketplaceHome = () => http.get<MarketHomeView>("/marketplace/home");
export const getMarketplacePolicy = () => http.get<MarketPolicy>("/marketplace/policy");
export const getMarketplaceListings = (params: { kind?: MarketListingKind; q?: string; sort?: string; page?: number; pageSize?: number }) => http.get<MarketListResponse<MarketListingView>>("/marketplace/listings", { params: compactApiParams(params) });
export const getMarketplaceListing = (id: string) => http.get<{ item: MarketListingView }>(`/marketplace/listings/${encodeURIComponent(id)}`);
export const getMyMarketplaceListings = () => http.get<{ items: MarketListingView[] }>("/marketplace/my/listings");
export const saveMarketplaceListing = (id: string | undefined, data: MarketListingInput) =>
    id ? http.put<{ item: MarketListingView }>(`/marketplace/listings/${encodeURIComponent(id)}`, data) : http.post<{ item: MarketListingView }>("/marketplace/listings", data);
/** 卖家预览：服务端用与公开详情一致的过滤规则返回买家视角，不落库。 */
export const previewMarketplaceScript = (data: MarketScriptImportInput) => http.post<{ bundle: ScriptBundle; summary: ScriptPublicSummary }>("/marketplace/script/preview", data);
export const getMarketplaceRequests = (params: { mine?: boolean; q?: string; page?: number; pageSize?: number }) =>
    http.get<MarketListResponse<MarketRequestView>>("/marketplace/requests", { params: compactApiParams({ ...params, mine: params.mine ? 1 : "" }) });
export const getMarketplaceRequest = (id: string) => http.get<{ item: MarketRequestView }>(`/marketplace/requests/${encodeURIComponent(id)}`);
export const saveMarketplaceRequest = (id: string | undefined, data: MarketRequestInput) =>
    id ? http.put<{ item: MarketRequestView }>(`/marketplace/requests/${encodeURIComponent(id)}`, data) : http.post<{ item: MarketRequestView }>("/marketplace/requests", data);
export const applyMarketplaceRequest = (id: string, data: MarketApplicationInput) => http.post<{ item: MarketApplicationView }>(`/marketplace/requests/${encodeURIComponent(id)}/applications`, data);
export const getMarketplaceRequestApplications = (id: string) => http.get<{ items: MarketApplicationView[] }>(`/marketplace/requests/${encodeURIComponent(id)}/applications`);
export const selectMarketplaceApplication = (requestId: string, applicationId: string) => http.post<{ item: MarketOrderView }>(`/marketplace/requests/${encodeURIComponent(requestId)}/select`, { applicationId });
export const getMarketplaceOrders = (params: { role?: "buyer" | "seller" | "all"; q?: string; page?: number; pageSize?: number }) => http.get<MarketListResponse<MarketOrderView>>("/marketplace/orders", { params: compactApiParams(params) });
export const getMarketplaceOrder = (id: string) => http.get<{ item: MarketOrderView }>(`/marketplace/orders/${encodeURIComponent(id)}`);
export const deliverMarketplaceOrder = (id: string, data: MarketDeliveryInput) => http.post<{ item: MarketOrderView }>(`/marketplace/orders/${encodeURIComponent(id)}/deliver`, data);
export const acceptMarketplaceOrder = (id: string) => http.post<{ item: MarketOrderView }>(`/marketplace/orders/${encodeURIComponent(id)}/accept`);
export const reviseMarketplaceOrder = (id: string, note: string) => http.post<{ item: MarketOrderView }>(`/marketplace/orders/${encodeURIComponent(id)}/revision`, { note });
export const cancelMarketplaceOrder = (id: string, reason: string) => http.post<{ item: MarketOrderView }>(`/marketplace/orders/${encodeURIComponent(id)}/cancel`, { reason });
export const disputeMarketplaceOrder = (id: string, reason: string) => http.post<{ item: MarketOrderView }>(`/marketplace/orders/${encodeURIComponent(id)}/dispute`, { reason });
export const purchaseMarketplaceListing = (id: string, idempotencyKey: string) => http.post<{ item: MarketOrderView }>(`/marketplace/listings/${encodeURIComponent(id)}/purchase`, undefined, { headers: { "Idempotency-Key": idempotencyKey } });
export const getMarketplaceLicense = (id: string) => http.get<{ item: MarketLicenseView }>(`/marketplace/licenses/${encodeURIComponent(id)}`);
export const importMarketplaceLicense = (id: string) => http.post<{ item: MarketLicenseView }>(`/marketplace/licenses/${encodeURIComponent(id)}/import`);
export const marketplaceLicenseContentUrl = (id: string) => `/api/marketplace/licenses/${encodeURIComponent(id)}/content`;
export const getMarketplaceInquiries = (role?: "buyer" | "seller") => http.get<{ items: MarketInquiryView[] }>("/marketplace/inquiries", { params: compactApiParams({ role }) });
export const createMarketplaceInquiry = (listingId: string, data: MarketInquiryInput) => http.post<{ item: MarketInquiryView }>(`/marketplace/listings/${encodeURIComponent(listingId)}/inquiries`, data);
export const replyMarketplaceInquiry = (id: string, reply: string) => http.post<{ item: MarketInquiryView }>(`/marketplace/inquiries/${encodeURIComponent(id)}/reply`, { reply });
export const closeMarketplaceInquiry = (id: string) => http.post<{ closed: boolean }>(`/marketplace/inquiries/${encodeURIComponent(id)}/close`);

// 管理端
export type MarketAdminVersionView = {
    id: string;
    version: number;
    status: MarketListingStatus;
    title: string;
    summary: string;
    coverUrl?: string;
    previewUrl?: string;
    sampleText?: string;
    scriptContent?: string;
    outlineContent?: string;
    charactersContent?: string;
    worldContent?: string;
    scriptBundle?: ScriptBundle;
    scriptScope?: ScriptScope;
    scriptPublicBundle?: ScriptBundle;
    scriptSummary?: ScriptImportSummary;
    scriptPublicSummary?: ScriptPublicSummary;
    rightsSource?: string;
    rightsProofs: MarketReferenceResource[];
    priceMicrocredits: number;
    licenseTerms: MarketLicenseTerms;
    dramaMeta: MarketDramaMeta;
    reviewNote?: string;
    submittedAt?: string;
    reviewedAt?: string;
    createdAt: string;
};
export type MarketAdminListingView = MarketListingView & {
    scriptContent?: string;
    rightsSource: string;
    rightsProofs: MarketReferenceResource[];
    versions: MarketAdminVersionView[];
};
export type MarketAdminRequestView = MarketRequestView & { confidentialNotes: string };
export type MarketFeaturedSlotView = { placement: string; itemKind: MarketFeaturedKind; itemId: string; sort: number; title?: string; status?: string; coverUrl?: string; previewUrl?: string; reason?: string };
export type MarketAdminFeaturedView = { slots: MarketFeaturedSlotView[] };
export type MarketLedgerView = {
    id: string;
    userId: string;
    userName: string;
    type: string;
    amountMicrocredits: number;
    availableDeltaMicrocredits: number;
    reservedDeltaMicrocredits: number;
    availableAfterMicrocredits: number;
    reservedAfterMicrocredits: number;
    marketOrderId?: string;
    orderNo?: string;
    note?: string;
    createdAt: string;
};

export const getAdminMarketplaceListings = (params: { kind?: string; status?: string; q?: string; page?: number; pageSize?: number }) =>
    http.get<MarketListResponse<MarketAdminListingView>>("/admin/marketplace/listings", { params: compactApiParams(params) });
export const getAdminMarketplaceListing = (id: string) => http.get<{ item: MarketAdminListingView }>(`/admin/marketplace/listings/${encodeURIComponent(id)}`);
export const reviewAdminMarketplaceListing = (id: string, versionId: string, decision: "approved" | "rejected", note: string) =>
    http.post<{ item: MarketAdminListingView }>(`/admin/marketplace/listings/${encodeURIComponent(id)}/review`, { versionId, decision, note });
export const offlineAdminMarketplaceListing = (id: string, reason: string) => http.post<{ item: MarketAdminListingView }>(`/admin/marketplace/listings/${encodeURIComponent(id)}/offline`, { reason });
export const getAdminMarketplaceRequests = (params: { status?: string; q?: string; page?: number; pageSize?: number }) => http.get<MarketListResponse<MarketAdminRequestView>>("/admin/marketplace/requests", { params: compactApiParams(params) });
export const getAdminMarketplaceRequest = (id: string) => http.get<{ item: MarketAdminRequestView }>(`/admin/marketplace/requests/${encodeURIComponent(id)}`);
export const reviewAdminMarketplaceRequest = (id: string, decision: "approved" | "rejected", note: string) => http.post<{ item: MarketAdminRequestView }>(`/admin/marketplace/requests/${encodeURIComponent(id)}/review`, { decision, note });
export const getAdminMarketplaceOrders = (params: { kind?: string; status?: string; q?: string; disputed?: boolean; page?: number; pageSize?: number }) =>
    http.get<MarketListResponse<MarketOrderView>>("/admin/marketplace/orders", { params: compactApiParams({ ...params, disputed: params.disputed ? 1 : "" }) });
export const resolveAdminMarketplaceOrder = (id: string, action: "settle" | "refund", note: string) => http.post<{ item: MarketOrderView }>(`/admin/marketplace/orders/${encodeURIComponent(id)}/resolve`, { action, note });
export const getAdminMarketplaceFeatured = () => http.get<MarketAdminFeaturedView>("/admin/marketplace/featured");
export const saveAdminMarketplaceFeatured = (slots: Array<{ placement: string; itemKind: MarketFeaturedKind; itemId: string; sort: number }>) => http.put<MarketAdminFeaturedView>("/admin/marketplace/featured", { slots });
export const getAdminMarketplaceLedger = (params: { orderNo?: string; userId?: string; status?: string; page?: number; pageSize?: number }) =>
    http.get<MarketListResponse<MarketLedgerView>>("/admin/marketplace/ledger", { params: compactApiParams(params) });
export const grantAdminMarketplaceCredits = (data: { userId: string; amountMicrocredits: number; reason: string }) => http.post<{ granted: boolean; account: { availableMicrocredits: number } }>("/admin/marketplace/grants", data);
export const getAdminMarketplacePolicy = () => http.get<MarketPolicy>("/admin/marketplace/policy");
export const updateAdminMarketplacePolicy = (paused: boolean) => http.put<MarketPolicy>("/admin/marketplace/policy", { paused });
