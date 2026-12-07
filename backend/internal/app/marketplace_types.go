package app

import (
	"encoding/json"
	"strings"
	"time"

	"yingce/backend/internal/model"
)

const (
	marketplacePolicySettingKey = "marketplace_policy"
	marketplaceMaxPageSize      = 50
	marketplaceTrialGrantMax    = int64(100_000_000) // 100 积分，防止误发放
	marketplaceListMaxRunes     = 160
	marketplaceSummaryMaxRunes  = 1000
)

// MarketLicenseTerms 是非独家授权条款快照；独家 / 买断需完整合同模板，首版不开放。
type MarketLicenseTerms struct {
	Kind       string `json:"kind"`
	Territory  string `json:"territory"`
	Term       string `json:"term"`
	Channels   string `json:"channels"`
	Adaptation string `json:"adaptation"`
	Sublicense bool   `json:"sublicense"`
}

// MarketDramaMeta 是成品剧的发行信息；完整母版不随公开列表返回。
type MarketDramaMeta struct {
	Episodes      int      `json:"episodes"`
	Language      string   `json:"language"`
	ReleaseStatus string   `json:"releaseStatus"`
	Regions       []string `json:"regions"`
	Channels      []string `json:"channels"`
}

type MarketReferenceResource struct {
	ResourceID string `json:"resourceId"`
	Kind       string `json:"kind"`
	URL        string `json:"url,omitempty"`
}

type MarketScriptPlanning struct {
	ScriptName string `json:"scriptName"`
	OneLine    string `json:"oneLine"`
	Outline    string `json:"outline"`
}

type MarketScriptBlock struct {
	ID           string `json:"id"`
	Text         string `json:"text"`
	Kind         string `json:"kind,omitempty"`
	Unrecognized bool   `json:"unrecognized,omitempty"`
}

type MarketScriptShot struct {
	ID         string   `json:"id"`
	Index      int      `json:"index"`
	Characters []string `json:"characters"`
	Scene      string   `json:"scene"`
	Props      []string `json:"props"`
	Camera     string   `json:"camera"`
	Prompt     string   `json:"prompt"`
	Sound      string   `json:"sound"`
	TimeRange  string   `json:"timeRange"`
	RawLines   []string `json:"rawLines,omitempty"`
}

type MarketScriptChapter struct {
	ID          string              `json:"id"`
	Number      int                 `json:"number"`
	Title       string              `json:"title"`
	Text        string              `json:"text"`
	Blocks      []MarketScriptBlock `json:"blocks"`
	Shots       []MarketScriptShot  `json:"shots"`
	WordCount   int                 `json:"wordCount"`
	NeedsReview bool                `json:"needsReview,omitempty"`
}

type MarketScriptOutlineEpisode struct {
	ID          string `json:"id"`
	Number      int    `json:"number"`
	Title       string `json:"title"`
	Text        string `json:"text"`
	NeedsReview bool   `json:"needsReview,omitempty"`
}

type MarketScriptOutlineNode struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Text  string `json:"text"`
}

type MarketScriptCharacter struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Role            string `json:"role"`
	Description     string `json:"description"`
	ImageResourceID string `json:"imageResourceId,omitempty"`
	ImageURL        string `json:"imageUrl,omitempty"`
	NeedsReview     bool   `json:"needsReview,omitempty"`
}

type MarketScriptWorldItem struct {
	ID              string `json:"id"`
	Kind            string `json:"kind"`
	Name            string `json:"name"`
	Description     string `json:"description"`
	ImageResourceID string `json:"imageResourceId,omitempty"`
	ImageURL        string `json:"imageUrl,omitempty"`
	NeedsReview     bool   `json:"needsReview,omitempty"`
}

type MarketScriptUnrecognizedLine struct {
	Line    int    `json:"line"`
	Text    string `json:"text"`
	Section string `json:"section"`
}

type MarketScriptBundle struct {
	SourceName        string                         `json:"sourceName"`
	SourceHash        string                         `json:"sourceHash"`
	ImportedAt        string                         `json:"importedAt,omitempty"`
	Planning          MarketScriptPlanning           `json:"planning"`
	Chapters          []MarketScriptChapter          `json:"chapters"`
	OutlineEpisodes   []MarketScriptOutlineEpisode   `json:"outlineEpisodes"`
	OutlineNodes      []MarketScriptOutlineNode      `json:"outlineNodes"`
	Characters        []MarketScriptCharacter        `json:"characters"`
	WorldItems        []MarketScriptWorldItem        `json:"worldItems"`
	UnrecognizedLines []MarketScriptUnrecognizedLine `json:"unrecognizedLines"`
	Warnings          []string                       `json:"warnings"`
}

type MarketScriptChapterSelection struct {
	Mode         string `json:"mode"`
	StartBlockID string `json:"startBlockId,omitempty"`
	EndBlockID   string `json:"endBlockId,omitempty"`
}

type MarketScriptScope struct {
	Chapters           map[string]MarketScriptChapterSelection `json:"chapters"`
	OutlineEpisodes    []string                                `json:"outlineEpisodes"`
	OutlineNodes       []string                                `json:"outlineNodes"`
	StoryOutlinePublic bool                                    `json:"storyOutlinePublic"`
	PlanningPublic     bool                                    `json:"planningPublic"`
	Characters         []string                                `json:"characters"`
	CharacterImages    []string                                `json:"characterImages"`
	WorldItems         []string                                `json:"worldItems"`
	WorldImages        []string                                `json:"worldImages"`
}

type MarketScriptImportInput struct {
	SourceName string             `json:"sourceName"`
	SourceHash string             `json:"sourceHash"`
	Bundle     MarketScriptBundle `json:"bundle"`
	Scope      MarketScriptScope  `json:"scope"`
}

type MarketScriptSummary struct {
	Chapters        int `json:"chapters"`
	OutlineEpisodes int `json:"outlineEpisodes"`
	OutlineNodes    int `json:"outlineNodes"`
	Shots           int `json:"shots"`
	Characters      int `json:"characters"`
	Scenes          int `json:"scenes"`
	WorldItems      int `json:"worldItems"`
	Props           int `json:"props"`
	Relations       int `json:"relations"`
	NeedsReview     int `json:"needsReview"`
}

type MarketScriptPublicSummary struct {
	Chapters        int `json:"chapters"`
	Fragments       int `json:"fragments"`
	OutlineEpisodes int `json:"outlineEpisodes"`
	OutlineNodes    int `json:"outlineNodes"`
	Characters      int `json:"characters"`
	CharacterImages int `json:"characterImages"`
	WorldItems      int `json:"worldItems"`
	WorldImages     int `json:"worldImages"`
	Shots           int `json:"shots"`
}

type MarketListingInput struct {
	Kind              string                   `json:"kind"`
	Title             string                   `json:"title"`
	Summary           string                   `json:"summary"`
	CoverResourceID   string                   `json:"coverResourceId"`
	PreviewResourceID string                   `json:"previewResourceId"`
	SampleText        string                   `json:"sampleText"`
	ScriptContent     string                   `json:"scriptContent"`
	OutlineContent    string                   `json:"outlineContent"`
	CharactersContent string                   `json:"charactersContent"`
	WorldContent      string                   `json:"worldContent"`
	ScriptImport      *MarketScriptImportInput `json:"scriptImport,omitempty"`
	RightsSource      string                   `json:"rightsSource"`
	RightsProofIDs    []string                 `json:"rightsProofResourceIds"`
	PriceMicrocredits int64                    `json:"priceMicrocredits"`
	LicenseTerms      MarketLicenseTerms       `json:"licenseTerms"`
	DramaMeta         MarketDramaMeta          `json:"dramaMeta"`
	Submit            bool                     `json:"submit"`
	IdempotencyKey    string                   `json:"idempotencyKey"`
}

type MarketRequestInput struct {
	Title              string                    `json:"title"`
	Summary            string                    `json:"summary"`
	Category           string                    `json:"category"`
	DeliverableSpec    string                    `json:"deliverableSpec"`
	DurationDays       int                       `json:"durationDays"`
	RevisionScope      string                    `json:"revisionScope"`
	BudgetMicrocredits int64                     `json:"budgetMicrocredits"`
	ReferenceResources []MarketReferenceResource `json:"referenceResources"`
	ConfidentialNotes  string                    `json:"confidentialNotes"`
	Submit             bool                      `json:"submit"`
}

type MarketApplicationInput struct {
	Message            string                    `json:"message"`
	PortfolioResources []MarketReferenceResource `json:"portfolioResources"`
}

type MarketDeliveryInput struct {
	Kind      string                    `json:"kind"`
	Note      string                    `json:"note"`
	Content   string                    `json:"content"`
	Resources []MarketReferenceResource `json:"resources"`
}

type MarketInquiryInput struct {
	Region    string `json:"region"`
	Purpose   string `json:"purpose"`
	TimeRange string `json:"timeRange"`
	Message   string `json:"message"`
}

type MarketReviewInput struct {
	VersionID string `json:"versionId"`
	Decision  string `json:"decision"`
	Note      string `json:"note"`
}

type MarketResolveInput struct {
	Action string `json:"action"`
	Note   string `json:"note"`
}

type MarketGrantInput struct {
	UserID string `json:"userId"`
	Amount int64  `json:"amountMicrocredits"`
	Reason string `json:"reason"`
}

type MarketPolicy struct {
	Paused    bool      `json:"paused"`
	UpdatedBy string    `json:"updatedBy,omitempty"`
	UpdatedAt time.Time `json:"updatedAt,omitempty"`
}

type MarketListingView struct {
	ID                   string                     `json:"id"`
	SellerID             string                     `json:"sellerId"`
	SellerName           string                     `json:"sellerName"`
	Kind                 model.MarketListingKind    `json:"kind"`
	Status               model.MarketListingStatus  `json:"status"`
	Title                string                     `json:"title"`
	Summary              string                     `json:"summary"`
	CoverURL             string                     `json:"coverUrl,omitempty"`
	PreviewURL           string                     `json:"previewUrl,omitempty"`
	CoverResourceID      string                     `json:"coverResourceId,omitempty"`
	PreviewResourceID    string                     `json:"previewResourceId,omitempty"`
	PriceMicrocredits    int64                      `json:"priceMicrocredits"`
	LicenseKind          string                     `json:"licenseKind"`
	LicenseTerms         MarketLicenseTerms         `json:"licenseTerms"`
	DramaMeta            MarketDramaMeta            `json:"dramaMeta"`
	SampleText           string                     `json:"sampleText,omitempty"`
	ScriptContent        string                     `json:"scriptContent,omitempty"`
	OutlineContent       string                     `json:"outlineContent,omitempty"`
	CharactersContent    string                     `json:"charactersContent,omitempty"`
	WorldContent         string                     `json:"worldContent,omitempty"`
	ScriptBundle         *MarketScriptBundle        `json:"scriptBundle,omitempty"`
	ScriptScope          *MarketScriptScope         `json:"scriptScope,omitempty"`
	ScriptSummary        *MarketScriptSummary       `json:"scriptSummary,omitempty"`
	ScriptPublicSummary  *MarketScriptPublicSummary `json:"scriptPublicSummary,omitempty"`
	ScriptReadingVersion int                        `json:"scriptReadingVersion,omitempty"`
	RightsSource         string                     `json:"rightsSource,omitempty"`
	RightsProofs         []MarketReferenceResource  `json:"rightsProofs,omitempty"`
	SampleAvailable      bool                       `json:"sampleAvailable"`
	PreviewAvailable     bool                       `json:"previewAvailable"`
	Version              int                        `json:"version"`
	VersionID            string                     `json:"versionId,omitempty"`
	ReviewNote           string                     `json:"reviewNote,omitempty"`
	CreatedAt            time.Time                  `json:"createdAt"`
	UpdatedAt            time.Time                  `json:"updatedAt"`
	Mine                 bool                       `json:"mine"`
	CanEdit              bool                       `json:"canEdit"`
	Licensed             bool                       `json:"licensed"`
	LicenseID            string                     `json:"licenseId,omitempty"`
	OrderID              string                     `json:"orderId,omitempty"`
}

type MarketRequestView struct {
	ID                 string                    `json:"id"`
	BuyerID            string                    `json:"buyerId"`
	BuyerName          string                    `json:"buyerName"`
	Status             model.MarketRequestStatus `json:"status"`
	Version            int                       `json:"version"`
	Title              string                    `json:"title"`
	Summary            string                    `json:"summary"`
	Category           string                    `json:"category"`
	DeliverableSpec    string                    `json:"deliverableSpec"`
	DurationDays       int                       `json:"durationDays"`
	RevisionScope      string                    `json:"revisionScope"`
	BudgetMicrocredits int64                     `json:"budgetMicrocredits"`
	ReferenceResources []MarketReferenceResource `json:"referenceResources"`
	ReviewNote         string                    `json:"reviewNote,omitempty"`
	MyApplication      *MarketApplicationView    `json:"myApplication,omitempty"`
	ApplicationCount   int64                     `json:"applicationCount"`
	SelectedOrderID    string                    `json:"selectedOrderId,omitempty"`
	CreatedAt          time.Time                 `json:"createdAt"`
	UpdatedAt          time.Time                 `json:"updatedAt"`
	Mine               bool                      `json:"mine"`
	CanApply           bool                      `json:"canApply"`
	CanEdit            bool                      `json:"canEdit"`
}

type MarketApplicationView struct {
	ID         string                        `json:"id"`
	RequestID  string                        `json:"requestId"`
	SellerID   string                        `json:"sellerId"`
	SellerName string                        `json:"sellerName"`
	Message    string                        `json:"message"`
	Status     model.MarketApplicationStatus `json:"status"`
	CreatedAt  time.Time                     `json:"createdAt"`
}

type MarketDeliveryView struct {
	ID        string                    `json:"id"`
	Version   int                       `json:"version"`
	Kind      model.MarketDeliveryKind  `json:"kind"`
	Note      string                    `json:"note"`
	Content   string                    `json:"content,omitempty"`
	Resources []MarketReferenceResource `json:"resources"`
	CreatedAt time.Time                 `json:"createdAt"`
}

type MarketLicenseView struct {
	ID               string             `json:"id"`
	OrderID          string             `json:"orderId"`
	ListingID        string             `json:"listingId"`
	ListingVersionID string             `json:"listingVersionId"`
	Title            string             `json:"title"`
	Terms            MarketLicenseTerms `json:"terms"`
	ImportProjectID  string             `json:"importProjectId,omitempty"`
	ImportedAt       *time.Time         `json:"importedAt,omitempty"`
	CreatedAt        time.Time          `json:"createdAt"`
}

type MarketOrderView struct {
	ID                 string                  `json:"id"`
	OrderNo            string                  `json:"orderNo"`
	Kind               model.MarketOrderKind   `json:"kind"`
	Status             model.MarketOrderStatus `json:"status"`
	BuyerID            string                  `json:"buyerId"`
	BuyerName          string                  `json:"buyerName"`
	SellerID           string                  `json:"sellerId"`
	SellerName         string                  `json:"sellerName"`
	Title              string                  `json:"title"`
	AmountMicrocredits int64                   `json:"amountMicrocredits"`
	Snapshot           map[string]any          `json:"snapshot"`
	Deliveries         []MarketDeliveryView    `json:"deliveries"`
	License            *MarketLicenseView      `json:"license,omitempty"`
	DeliveryCount      int                     `json:"deliveryCount"`
	RevisionNote       string                  `json:"revisionNote,omitempty"`
	DisputeReason      string                  `json:"disputeReason,omitempty"`
	ResolutionAction   string                  `json:"resolutionAction,omitempty"`
	ResolutionNote     string                  `json:"resolutionNote,omitempty"`
	CreatedAt          time.Time               `json:"createdAt"`
	UpdatedAt          time.Time               `json:"updatedAt"`
	CanDeliver         bool                    `json:"canDeliver"`
	CanAccept          bool                    `json:"canAccept"`
	CanRevise          bool                    `json:"canRevise"`
	CanDispute         bool                    `json:"canDispute"`
	CanCancel          bool                    `json:"canCancel"`
	CanResolve         bool                    `json:"canResolve"`
	CanImport          bool                    `json:"canImport"`
}

type MarketInquiryView struct {
	ID           string                    `json:"id"`
	ListingID    string                    `json:"listingId"`
	ListingTitle string                    `json:"listingTitle"`
	BuyerID      string                    `json:"buyerId"`
	BuyerName    string                    `json:"buyerName"`
	SellerID     string                    `json:"sellerId"`
	SellerName   string                    `json:"sellerName"`
	Region       string                    `json:"region"`
	Purpose      string                    `json:"purpose"`
	TimeRange    string                    `json:"timeRange"`
	Message      string                    `json:"message"`
	Status       model.MarketInquiryStatus `json:"status"`
	Reply        string                    `json:"reply,omitempty"`
	RepliedAt    *time.Time                `json:"repliedAt,omitempty"`
	CreatedAt    time.Time                 `json:"createdAt"`
	Mine         bool                      `json:"mine"`
	CanReply     bool                      `json:"canReply"`
	CanClose     bool                      `json:"canClose"`
}

type MarketHomeView struct {
	Hero       *MarketListingView  `json:"hero,omitempty"`
	Script     *MarketListingView  `json:"script,omitempty"`
	Request    *MarketRequestView  `json:"request,omitempty"`
	Grid       []MarketListingView `json:"grid"`
	Requests   []MarketRequestView `json:"requests"`
	Configured bool                `json:"configured"`
}

type MarketAdminListingView struct {
	MarketListingView
	Versions []MarketAdminVersionView `json:"versions"`
}

type MarketAdminVersionView struct {
	ID                  string                     `json:"id"`
	Version             int                        `json:"version"`
	Status              model.MarketListingStatus  `json:"status"`
	Title               string                     `json:"title"`
	Summary             string                     `json:"summary"`
	CoverURL            string                     `json:"coverUrl,omitempty"`
	PreviewURL          string                     `json:"previewUrl,omitempty"`
	SampleText          string                     `json:"sampleText,omitempty"`
	ScriptContent       string                     `json:"scriptContent,omitempty"`
	OutlineContent      string                     `json:"outlineContent,omitempty"`
	CharactersContent   string                     `json:"charactersContent,omitempty"`
	WorldContent        string                     `json:"worldContent,omitempty"`
	ScriptBundle        *MarketScriptBundle        `json:"scriptBundle,omitempty"`
	ScriptScope         *MarketScriptScope         `json:"scriptScope,omitempty"`
	ScriptPublicBundle  *MarketScriptBundle        `json:"scriptPublicBundle,omitempty"`
	ScriptSummary       *MarketScriptSummary       `json:"scriptSummary,omitempty"`
	ScriptPublicSummary *MarketScriptPublicSummary `json:"scriptPublicSummary,omitempty"`
	RightsSource        string                     `json:"rightsSource,omitempty"`
	RightsProofs        []MarketReferenceResource  `json:"rightsProofs"`
	PriceMicrocredits   int64                      `json:"priceMicrocredits"`
	LicenseTerms        MarketLicenseTerms         `json:"licenseTerms"`
	DramaMeta           MarketDramaMeta            `json:"dramaMeta"`
	ReviewNote          string                     `json:"reviewNote,omitempty"`
	SubmittedAt         *time.Time                 `json:"submittedAt,omitempty"`
	ReviewedAt          *time.Time                 `json:"reviewedAt,omitempty"`
	CreatedAt           time.Time                  `json:"createdAt"`
}

type MarketFeaturedSlotView struct {
	Placement  string                   `json:"placement"`
	ItemKind   model.MarketFeaturedKind `json:"itemKind"`
	ItemID     string                   `json:"itemId"`
	Sort       int                      `json:"sort"`
	Title      string                   `json:"title,omitempty"`
	Status     string                   `json:"status,omitempty"`
	CoverURL   string                   `json:"coverUrl,omitempty"`
	PreviewURL string                   `json:"previewUrl,omitempty"`
	Reason     string                   `json:"reason,omitempty"`
}

type MarketLedgerView struct {
	ID                 string                 `json:"id"`
	UserID             string                 `json:"userId"`
	UserName           string                 `json:"userName"`
	Type               model.CreditLedgerType `json:"type"`
	AmountMicrocredits int64                  `json:"amountMicrocredits"`
	AvailableDelta     int64                  `json:"availableDeltaMicrocredits"`
	ReservedDelta      int64                  `json:"reservedDeltaMicrocredits"`
	AvailableAfter     int64                  `json:"availableAfterMicrocredits"`
	ReservedAfter      int64                  `json:"reservedAfterMicrocredits"`
	MarketOrderID      string                 `json:"marketOrderId,omitempty"`
	OrderNo            string                 `json:"orderNo,omitempty"`
	Note               string                 `json:"note,omitempty"`
	CreatedAt          time.Time              `json:"createdAt"`
}

func decodeMarketJSON[T any](raw string) T {
	var value T
	if strings.TrimSpace(raw) != "" {
		_ = json.Unmarshal([]byte(raw), &value)
	}
	return value
}

func encodeMarketJSON(value any) string {
	encoded, err := json.Marshal(value)
	if err != nil {
		return "{}"
	}
	return string(encoded)
}
