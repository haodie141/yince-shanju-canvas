package service

import (
	"yingce/backend/internal/app"
	"yingce/backend/internal/model"
)

type (
	MarketListingKind   = model.MarketListingKind
	MarketListingStatus = model.MarketListingStatus
	MarketRequestStatus = model.MarketRequestStatus
	MarketOrderKind     = model.MarketOrderKind
	MarketOrderStatus   = model.MarketOrderStatus
	MarketFeaturedKind  = model.MarketFeaturedKind

	MarketLicenseTerms      = app.MarketLicenseTerms
	MarketDramaMeta         = app.MarketDramaMeta
	MarketReferenceResource = app.MarketReferenceResource
	MarketListingInput      = app.MarketListingInput
	MarketRequestInput      = app.MarketRequestInput
	MarketApplicationInput  = app.MarketApplicationInput
	MarketDeliveryInput     = app.MarketDeliveryInput
	MarketInquiryInput      = app.MarketInquiryInput
	MarketReviewInput       = app.MarketReviewInput
	MarketResolveInput      = app.MarketResolveInput
	MarketGrantInput        = app.MarketGrantInput
	MarketFeaturedSlotInput = app.MarketFeaturedSlotInput
	MarketScriptBundle      = app.MarketScriptBundle
	MarketScriptScope       = app.MarketScriptScope
	MarketScriptImportInput = app.MarketScriptImportInput
	MarketScriptPreviewView = app.MarketScriptPreviewView
	MarketPolicy            = app.MarketPolicy
	MarketListingView       = app.MarketListingView
	MarketRequestView       = app.MarketRequestView
	MarketApplicationView   = app.MarketApplicationView
	MarketOrderView         = app.MarketOrderView
	MarketLicenseView       = app.MarketLicenseView
	MarketInquiryView       = app.MarketInquiryView
	MarketHomeView          = app.MarketHomeView
	MarketAdminListingView  = app.MarketAdminListingView
	MarketAdminRequestView  = app.MarketAdminRequestView
	MarketAdminFeaturedView = app.MarketAdminFeaturedView
	MarketLedgerView        = app.MarketLedgerView
)
