package model

import "time"

type MarketListingKind string
type MarketListingStatus string
type MarketRequestStatus string
type MarketApplicationStatus string
type MarketOrderKind string
type MarketOrderStatus string
type MarketDeliveryKind string
type MarketInquiryStatus string
type MarketFeaturedKind string

const (
	MarketListingKindScript MarketListingKind = "script"
	MarketListingKindDrama  MarketListingKind = "drama"

	MarketListingStatusDraft    MarketListingStatus = "draft"
	MarketListingStatusPending  MarketListingStatus = "pending"
	MarketListingStatusApproved MarketListingStatus = "approved"
	MarketListingStatusRejected MarketListingStatus = "rejected"
	MarketListingStatusOffline  MarketListingStatus = "offline"

	MarketRequestStatusDraft    MarketRequestStatus = "draft"
	MarketRequestStatusPending  MarketRequestStatus = "pending"
	MarketRequestStatusApproved MarketRequestStatus = "approved"
	MarketRequestStatusRejected MarketRequestStatus = "rejected"
	MarketRequestStatusAwarded  MarketRequestStatus = "awarded"
	MarketRequestStatusClosed   MarketRequestStatus = "closed"

	MarketApplicationStatusPending   MarketApplicationStatus = "pending"
	MarketApplicationStatusSelected  MarketApplicationStatus = "selected"
	MarketApplicationStatusRejected  MarketApplicationStatus = "rejected"
	MarketApplicationStatusWithdrawn MarketApplicationStatus = "withdrawn"

	MarketOrderKindRequest MarketOrderKind = "request"
	MarketOrderKindScript  MarketOrderKind = "script"
	MarketOrderKindDrama   MarketOrderKind = "drama"

	MarketOrderStatusPendingDelivery   MarketOrderStatus = "pending_delivery"
	MarketOrderStatusPendingAcceptance MarketOrderStatus = "pending_acceptance"
	MarketOrderStatusRevision          MarketOrderStatus = "revision"
	MarketOrderStatusCompleted         MarketOrderStatus = "completed"
	MarketOrderStatusCancelled         MarketOrderStatus = "cancelled"
	MarketOrderStatusDisputed          MarketOrderStatus = "disputed"
	MarketOrderStatusRefunded          MarketOrderStatus = "refunded"

	MarketDeliveryKindFile    MarketDeliveryKind = "file"
	MarketDeliveryKindText    MarketDeliveryKind = "text"
	MarketDeliveryKindProject MarketDeliveryKind = "project"

	MarketInquiryStatusOpen    MarketInquiryStatus = "open"
	MarketInquiryStatusReplied MarketInquiryStatus = "replied"
	MarketInquiryStatusClosed  MarketInquiryStatus = "closed"

	MarketFeaturedKindListing MarketFeaturedKind = "listing"
	MarketFeaturedKindRequest MarketFeaturedKind = "request"

	// 市场试点额度和交易流水的类型；与生成计费、现金充值保持独立语义。
	CreditLedgerMarketGrant   CreditLedgerType = "market_grant"
	CreditLedgerMarketEscrow  CreditLedgerType = "market_escrow"
	CreditLedgerMarketSettle  CreditLedgerType = "market_settle"
	CreditLedgerMarketRelease CreditLedgerType = "market_release"
	CreditLedgerMarketIncome  CreditLedgerType = "market_income"
	CreditLedgerMarketSpend   CreditLedgerType = "market_spend"
)

// MarketListing 是剧本 / 成品剧的交易主体。公开字段来自已审核通过的当前版本，
// 新版本提交后仍沿用旧版本对外展示，直到管理员审核通过。
type MarketListing struct {
	ID                string              `json:"id" gorm:"primaryKey;size:36"`
	SellerID          string              `json:"sellerId" gorm:"size:36;index:idx_market_listing_seller,priority:1"`
	Kind              MarketListingKind   `json:"kind" gorm:"size:16;index:idx_market_listing_kind_status,priority:1"`
	Status            MarketListingStatus `json:"status" gorm:"size:16;index:idx_market_listing_kind_status,priority:2"`
	CurrentVersionID  string              `json:"currentVersionId,omitempty" gorm:"size:36"`
	Title             string              `json:"title" gorm:"size:160;index"`
	Summary           string              `json:"summary" gorm:"size:1000"`
	CoverResourceID   string              `json:"coverResourceId,omitempty" gorm:"size:36"`
	PreviewResourceID string              `json:"previewResourceId,omitempty" gorm:"size:36"`
	PriceMicrocredits int64               `json:"priceMicrocredits"`
	LicenseKind       string              `json:"licenseKind" gorm:"size:32"`
	OfflineReason     string              `json:"offlineReason,omitempty" gorm:"size:800"`
	OfflineBy         string              `json:"offlineBy,omitempty" gorm:"size:36"`
	OfflineAt         *time.Time          `json:"offlineAt,omitempty"`
	CreatedAt         time.Time           `json:"createdAt" gorm:"index:idx_market_listing_created"`
	UpdatedAt         time.Time           `json:"updatedAt"`
}

// MarketListingVersion 是上架快照。已成交订单和授权保留其版本号与条款，不随新版修改。
type MarketListingVersion struct {
	ID                 string              `json:"id" gorm:"primaryKey;size:36"`
	ListingID          string              `json:"listingId" gorm:"size:36;uniqueIndex:idx_market_listing_version,priority:1"`
	Version            int                 `json:"version" gorm:"uniqueIndex:idx_market_listing_version,priority:2"`
	Status             MarketListingStatus `json:"status" gorm:"size:16;index"`
	Title              string              `json:"title" gorm:"size:160"`
	Summary            string              `json:"summary" gorm:"size:1000"`
	CoverResourceID    string              `json:"coverResourceId,omitempty" gorm:"size:36"`
	PreviewResourceID  string              `json:"previewResourceId,omitempty" gorm:"size:36"`
	SampleText         string              `json:"sampleText,omitempty" gorm:"type:text"`
	ScriptContent      string              `json:"-" gorm:"type:text"`
	OutlineContent     string              `json:"-" gorm:"type:text"`
	CharactersContent  string              `json:"-" gorm:"type:text"`
	WorldContent       string              `json:"-" gorm:"type:text"`
	ScriptBundleJSON   string              `json:"-" gorm:"type:text"`
	ScriptScopeJSON    string              `json:"-" gorm:"type:text"`
	PriceMicrocredits  int64               `json:"priceMicrocredits"`
	RightsSource       string              `json:"rightsSource" gorm:"size:1000"`
	RightsProofIDsJSON string              `json:"-" gorm:"type:text"`
	DramaMetaJSON      string              `json:"dramaMetaJson,omitempty" gorm:"type:text"`
	LicenseTermsJSON   string              `json:"licenseTermsJson" gorm:"type:text"`
	ReviewNote         string              `json:"reviewNote,omitempty" gorm:"size:800"`
	ReviewedBy         string              `json:"reviewedBy,omitempty" gorm:"size:36"`
	ReviewedAt         *time.Time          `json:"reviewedAt,omitempty"`
	SubmittedAt        *time.Time          `json:"submittedAt,omitempty"`
	CreatedAt          time.Time           `json:"createdAt"`
	UpdatedAt          time.Time           `json:"updatedAt"`
}

// MarketRequest 是制作需求。审核通过后可供创作者申请；一旦选定接单人即锁定为 awarded。
type MarketRequest struct {
	ID                       string              `json:"id" gorm:"primaryKey;size:36"`
	BuyerID                  string              `json:"buyerId" gorm:"size:36;index:idx_market_request_buyer,priority:1"`
	Status                   MarketRequestStatus `json:"status" gorm:"size:16;index"`
	Version                  int                 `json:"version"`
	Title                    string              `json:"title" gorm:"size:160;index"`
	Summary                  string              `json:"summary" gorm:"size:1000"`
	Category                 string              `json:"category" gorm:"size:60"`
	DeliverableSpec          string              `json:"deliverableSpec" gorm:"size:1000"`
	DurationDays             int                 `json:"durationDays"`
	RevisionScope            string              `json:"revisionScope" gorm:"size:500"`
	BudgetMicrocredits       int64               `json:"budgetMicrocredits"`
	ReferenceResourceIDsJSON string              `json:"-" gorm:"type:text"`
	ConfidentialNotes        string              `json:"-" gorm:"type:text"`
	ReviewNote               string              `json:"reviewNote,omitempty" gorm:"size:800"`
	ReviewedBy               string              `json:"reviewedBy,omitempty" gorm:"size:36"`
	ReviewedAt               *time.Time          `json:"reviewedAt,omitempty"`
	SelectedOrderID          string              `json:"selectedOrderId,omitempty" gorm:"size:36"`
	CreatedAt                time.Time           `json:"createdAt" gorm:"index:idx_market_request_created"`
	UpdatedAt                time.Time           `json:"updatedAt"`
}

type MarketApplication struct {
	ID                       string                  `json:"id" gorm:"primaryKey;size:36"`
	RequestID                string                  `json:"requestId" gorm:"size:36;uniqueIndex:idx_market_application_unique,priority:1"`
	SellerID                 string                  `json:"sellerId" gorm:"size:36;uniqueIndex:idx_market_application_unique,priority:2;index:idx_market_application_seller"`
	Message                  string                  `json:"message" gorm:"size:800"`
	PortfolioResourceIDsJSON string                  `json:"-" gorm:"type:text"`
	Status                   MarketApplicationStatus `json:"status" gorm:"size:16;index"`
	CreatedAt                time.Time               `json:"createdAt"`
	UpdatedAt                time.Time               `json:"updatedAt"`
}

// MarketOrder 是正式交易记录。SnapshotJSON 固化成交时的作品版本、预算、授权和验收条件。
type MarketOrder struct {
	ID                  string            `json:"id" gorm:"primaryKey;size:36"`
	OrderNo             string            `json:"orderNo" gorm:"size:40;uniqueIndex"`
	Kind                MarketOrderKind   `json:"kind" gorm:"size:16;index:idx_market_order_kind_status,priority:1"`
	Status              MarketOrderStatus `json:"status" gorm:"size:24;index:idx_market_order_kind_status,priority:2"`
	BuyerID             string            `json:"buyerId" gorm:"size:36;index:idx_market_order_buyer_created,priority:1;uniqueIndex:idx_market_order_idempotency,priority:1"`
	SellerID            string            `json:"sellerId" gorm:"size:36;index:idx_market_order_seller_created,priority:1"`
	RequestID           string            `json:"requestId,omitempty" gorm:"size:36;index"`
	ListingID           string            `json:"listingId,omitempty" gorm:"size:36;index"`
	ListingVersionID    string            `json:"listingVersionId,omitempty" gorm:"size:36"`
	AmountMicrocredits  int64             `json:"amountMicrocredits"`
	SnapshotJSON        string            `json:"-" gorm:"type:text"`
	IdempotencyKey      string            `json:"-" gorm:"size:160;uniqueIndex:idx_market_order_idempotency,priority:2"`
	DeliveryCount       int               `json:"deliveryCount"`
	RevisionNote        string            `json:"revisionNote,omitempty" gorm:"size:800"`
	RevisionRequestedAt *time.Time        `json:"revisionRequestedAt,omitempty"`
	AcceptedAt          *time.Time        `json:"acceptedAt,omitempty"`
	CancelledAt         *time.Time        `json:"cancelledAt,omitempty"`
	SettledAt           *time.Time        `json:"settledAt,omitempty"`
	RefundedAt          *time.Time        `json:"refundedAt,omitempty"`
	DisputeReason       string            `json:"disputeReason,omitempty" gorm:"size:800"`
	DisputeOpenedBy     string            `json:"disputeOpenedBy,omitempty" gorm:"size:36"`
	ResolutionAction    string            `json:"resolutionAction,omitempty" gorm:"size:24"`
	ResolutionNote      string            `json:"resolutionNote,omitempty" gorm:"size:800"`
	ResolvedBy          string            `json:"resolvedBy,omitempty" gorm:"size:36"`
	ResolvedAt          *time.Time        `json:"resolvedAt,omitempty"`
	CreatedAt           time.Time         `json:"createdAt" gorm:"index:idx_market_order_buyer_created,priority:2;index:idx_market_order_seller_created,priority:2"`
	UpdatedAt           time.Time         `json:"updatedAt"`
}

type MarketDelivery struct {
	ID              string             `json:"id" gorm:"primaryKey;size:36"`
	OrderID         string             `json:"orderId" gorm:"size:36;index:idx_market_delivery_order_version,priority:1"`
	Version         int                `json:"version" gorm:"index:idx_market_delivery_order_version,priority:2"`
	Kind            MarketDeliveryKind `json:"kind" gorm:"size:16"`
	Note            string             `json:"note" gorm:"size:800"`
	Content         string             `json:"-" gorm:"type:text"`
	ResourceIDsJSON string             `json:"-" gorm:"type:text"`
	CreatedBy       string             `json:"createdBy" gorm:"size:36"`
	CreatedAt       time.Time          `json:"createdAt"`
}

// MarketLicense 是剧本 / 成品剧的授权凭证；ImportProjectID 记录导入买方草稿的结果，保证重试不重复建档。
type MarketLicense struct {
	ID               string     `json:"id" gorm:"primaryKey;size:36"`
	OrderID          string     `json:"orderId" gorm:"size:36;uniqueIndex"`
	ListingID        string     `json:"listingId" gorm:"size:36;index"`
	ListingVersionID string     `json:"listingVersionId" gorm:"size:36"`
	BuyerID          string     `json:"buyerId" gorm:"size:36;index"`
	SellerID         string     `json:"sellerId" gorm:"size:36;index"`
	TermsJSON        string     `json:"licenseTermsJson" gorm:"type:text"`
	SnapshotJSON     string     `json:"-" gorm:"type:text"`
	ImportProjectID  string     `json:"importProjectId,omitempty" gorm:"size:36"`
	ImportedAt       *time.Time `json:"importedAt,omitempty"`
	CreatedAt        time.Time  `json:"createdAt"`
}

type MarketInquiry struct {
	ID        string              `json:"id" gorm:"primaryKey;size:36"`
	ListingID string              `json:"listingId" gorm:"size:36;index:idx_market_inquiry_listing"`
	BuyerID   string              `json:"buyerId" gorm:"size:36;index:idx_market_inquiry_buyer"`
	SellerID  string              `json:"sellerId" gorm:"size:36;index:idx_market_inquiry_seller"`
	Region    string              `json:"region" gorm:"size:200"`
	Purpose   string              `json:"purpose" gorm:"size:300"`
	TimeRange string              `json:"timeRange" gorm:"size:200"`
	Message   string              `json:"message" gorm:"size:1000"`
	Status    MarketInquiryStatus `json:"status" gorm:"size:16;index"`
	Reply     string              `json:"reply,omitempty" gorm:"size:1000"`
	RepliedBy string              `json:"repliedBy,omitempty" gorm:"size:36"`
	RepliedAt *time.Time          `json:"repliedAt,omitempty"`
	CreatedAt time.Time           `json:"createdAt"`
	UpdatedAt time.Time           `json:"updatedAt"`
}

// MarketFeaturedSlot 保存首屏一大两小与下方精选网格；item 失效时后台视图给出真实原因。
type MarketFeaturedSlot struct {
	ID        string             `json:"id" gorm:"primaryKey;size:36"`
	Placement string             `json:"placement" gorm:"size:24;uniqueIndex:idx_market_featured_unique,priority:1"`
	ItemKind  MarketFeaturedKind `json:"itemKind" gorm:"size:16;uniqueIndex:idx_market_featured_unique,priority:2"`
	ItemID    string             `json:"itemId" gorm:"size:36;uniqueIndex:idx_market_featured_unique,priority:3"`
	Sort      int                `json:"sort" gorm:"index"`
	CreatedBy string             `json:"createdBy,omitempty" gorm:"size:36"`
	CreatedAt time.Time          `json:"createdAt"`
	UpdatedAt time.Time          `json:"updatedAt"`
}
