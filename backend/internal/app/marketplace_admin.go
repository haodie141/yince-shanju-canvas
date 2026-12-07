package app

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

type MarketAdminRequestView struct {
	MarketRequestView
	ConfidentialNotes string `json:"confidentialNotes"`
}

type MarketFeaturedSlotInput struct {
	Placement string                   `json:"placement"`
	ItemKind  model.MarketFeaturedKind `json:"itemKind"`
	ItemID    string                   `json:"itemId"`
	Sort      int                      `json:"sort"`
}

type MarketAdminFeaturedView struct {
	Slots []MarketFeaturedSlotView `json:"slots"`
}

func (s *Service) AdminMarketplaceListings(actor *model.User, kind model.MarketListingKind, status model.MarketListingStatus, keyword string, page, pageSize int) ([]MarketAdminListingView, int64, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > marketplaceMaxPageSize {
		pageSize = 20
	}
	listings, total, err := s.repo.MarketListings(repository.MarketListingQuery{Kind: kind, Status: status, Keyword: keyword, Limit: pageSize, Offset: (page - 1) * pageSize})
	if err != nil {
		return nil, 0, err
	}
	users := s.marketUsers(userIDsOfListings(listings)...)
	items := make([]MarketAdminListingView, 0, len(listings))
	for _, listing := range listings {
		view := s.marketListingView(listing, actor, users, true)
		items = append(items, MarketAdminListingView{MarketListingView: view})
	}
	return items, total, nil
}

func (s *Service) AdminMarketplaceListingDetail(actor *model.User, id string) (*MarketAdminListingView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	listing, err := s.repo.MarketListing(id)
	if err != nil {
		return nil, NotFound("作品不存在")
	}
	users := s.marketUsers(listing.SellerID)
	view := MarketAdminListingView{MarketListingView: s.marketListingView(*listing, actor, users, true)}
	versions, err := s.repo.MarketListingVersions(listing.ID)
	if err != nil {
		return nil, err
	}
	view.Versions = make([]MarketAdminVersionView, 0, len(versions))
	for _, version := range versions {
		proofs := s.marketResourceRefsForAdmin("/api/admin/marketplace/listings/"+listing.ID+"/proofs/", version.RightsProofIDsJSON)
		versionView := MarketAdminVersionView{
			ID: version.ID, Version: version.Version, Status: version.Status, ReviewNote: version.ReviewNote,
			Title: version.Title, Summary: version.Summary,
			CoverURL:   s.marketListingResourceURL(listing.ID, version.ID, "cover"),
			PreviewURL: s.marketListingResourceURL(listing.ID, version.ID, "preview"),
			SampleText: version.SampleText, ScriptContent: version.ScriptContent, RightsSource: version.RightsSource,
			OutlineContent: version.OutlineContent, CharactersContent: version.CharactersContent, WorldContent: version.WorldContent,
			RightsProofs: proofs, PriceMicrocredits: version.PriceMicrocredits,
			LicenseTerms: decodeMarketJSON[MarketLicenseTerms](version.LicenseTermsJSON),
			DramaMeta:    decodeMarketJSON[MarketDramaMeta](version.DramaMetaJSON),
			SubmittedAt:  version.SubmittedAt, ReviewedAt: version.ReviewedAt, CreatedAt: version.CreatedAt,
		}
		if bundle, scope := marketScriptImportFromVersion(&version); bundle != nil && scope != nil {
			imageURL := func(resourceID string) string {
				return s.marketScriptAssetURL(listing.ID, version.ID, resourceID)
			}
			summary := marketScriptSummary(bundle)
			publicBundle, publicSummary := marketScriptPublicBundle(*bundle, *scope, imageURL)
			fullBundle := marketScriptBundleWithURLs(*bundle, imageURL)
			versionView.ScriptBundle = &fullBundle
			versionView.ScriptScope = scope
			versionView.ScriptSummary = &summary
			versionView.ScriptPublicBundle = &publicBundle
			versionView.ScriptPublicSummary = &publicSummary
		}
		view.Versions = append(view.Versions, versionView)
	}
	if latest, err := s.repo.MarketListingLatestVersion(listing.ID); err == nil {
		view.ScriptContent = latest.ScriptContent
		view.RightsSource = latest.RightsSource
		view.RightsProofs = s.marketResourceRefsForAdmin("/api/admin/marketplace/listings/"+listing.ID+"/proofs/", latest.RightsProofIDsJSON)
	}
	if view.RightsProofs == nil {
		view.RightsProofs = []MarketReferenceResource{}
	}
	return &view, nil
}

func (s *Service) marketResourceRefsForAdmin(prefix, raw string) []MarketReferenceResource {
	refs := decodeMarketJSON[[]MarketReferenceResource](raw)
	for index := range refs {
		refs[index].URL = prefix + refs[index].ResourceID
	}
	if refs == nil {
		return []MarketReferenceResource{}
	}
	return refs
}

func (s *Service) AdminReviewMarketListing(actor *model.User, listingID string, input MarketReviewInput) (*MarketAdminListingView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	decision := strings.TrimSpace(input.Decision)
	if decision != string(model.MarketListingStatusApproved) && decision != string(model.MarketListingStatusRejected) {
		return nil, BadAuthRequest("请选择通过或退回")
	}
	if decision == string(model.MarketListingStatusRejected) && strings.TrimSpace(input.Note) == "" {
		return nil, BadAuthRequest("退回必须填写原因")
	}
	if strings.TrimSpace(input.VersionID) == "" {
		return nil, BadAuthRequest("请指定要审核的版本")
	}
	_, err := s.repo.ReviewMarketListing(listingID, input.VersionID, decision, actor.ID, strings.TrimSpace(input.Note), time.Now())
	if errors.Is(err, repository.ErrMarketOrderState) {
		return nil, NewAppError(http.StatusConflict, "该版本已被处理或不是待审核状态")
	}
	if err != nil {
		return nil, err
	}
	if err := s.appendAdminAudit(actor, "marketplace.listing.review", "market_listing", listingID, "审核交易市场作品版本", map[string]any{
		"versionId": input.VersionID, "decision": decision, "note": strings.TrimSpace(input.Note),
	}); err != nil {
		return nil, err
	}
	return s.AdminMarketplaceListingDetail(actor, listingID)
}

func (s *Service) AdminOfflineMarketListing(actor *model.User, listingID, reason string) (*MarketAdminListingView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	if strings.TrimSpace(reason) == "" {
		return nil, BadAuthRequest("下架必须填写原因")
	}
	if _, err := s.repo.OfflineMarketListing(listingID, actor.ID, strings.TrimSpace(reason), time.Now()); err != nil {
		return nil, err
	}
	if err := s.appendAdminAudit(actor, "marketplace.listing.offline", "market_listing", listingID, "下架交易市场作品", map[string]any{"reason": strings.TrimSpace(reason)}); err != nil {
		return nil, err
	}
	return s.AdminMarketplaceListingDetail(actor, listingID)
}

func (s *Service) AdminMarketplaceRequests(actor *model.User, status model.MarketRequestStatus, keyword string, page, pageSize int) ([]MarketAdminRequestView, int64, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > marketplaceMaxPageSize {
		pageSize = 20
	}
	requests, total, err := s.repo.MarketRequests(repository.MarketRequestQuery{Status: status, Keyword: keyword, Limit: pageSize, Offset: (page - 1) * pageSize})
	if err != nil {
		return nil, 0, err
	}
	views, err := s.marketRequestViews(actor, requests, true)
	if err != nil {
		return nil, 0, err
	}
	items := make([]MarketAdminRequestView, 0, len(views))
	for index, view := range views {
		items = append(items, MarketAdminRequestView{MarketRequestView: view, ConfidentialNotes: requests[index].ConfidentialNotes})
	}
	return items, total, nil
}

func (s *Service) AdminMarketplaceRequestDetail(actor *model.User, requestID string) (*MarketAdminRequestView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	request, err := s.repo.MarketRequest(requestID)
	if err != nil {
		return nil, NotFound("需求不存在")
	}
	views, err := s.marketRequestViews(actor, []model.MarketRequest{*request}, true)
	if err != nil || len(views) == 0 {
		return nil, err
	}
	return &MarketAdminRequestView{MarketRequestView: views[0], ConfidentialNotes: request.ConfidentialNotes}, nil
}

func (s *Service) AdminReviewMarketRequest(actor *model.User, requestID string, input MarketReviewInput) (*MarketAdminRequestView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	decision := strings.TrimSpace(input.Decision)
	if decision != string(model.MarketRequestStatusApproved) && decision != string(model.MarketRequestStatusRejected) {
		return nil, BadAuthRequest("请选择通过或退回")
	}
	if decision == string(model.MarketRequestStatusRejected) && strings.TrimSpace(input.Note) == "" {
		return nil, BadAuthRequest("退回必须填写原因")
	}
	request, err := s.repo.ReviewMarketRequest(requestID, decision, actor.ID, strings.TrimSpace(input.Note), time.Now())
	if errors.Is(err, repository.ErrMarketOrderState) {
		return nil, NewAppError(http.StatusConflict, "该需求已被处理或不是待审核状态")
	}
	if err != nil {
		return nil, err
	}
	if err := s.appendAdminAudit(actor, "marketplace.request.review", "market_request", requestID, "审核交易市场制作需求", map[string]any{"decision": decision, "note": strings.TrimSpace(input.Note)}); err != nil {
		return nil, err
	}
	views, err := s.marketRequestViews(actor, []model.MarketRequest{*request}, true)
	if err != nil || len(views) == 0 {
		return nil, err
	}
	return &MarketAdminRequestView{MarketRequestView: views[0], ConfidentialNotes: request.ConfidentialNotes}, nil
}

func (s *Service) AdminMarketplaceOrders(actor *model.User, kind model.MarketOrderKind, status model.MarketOrderStatus, keyword string, disputed bool, page, pageSize int) ([]MarketOrderView, int64, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > marketplaceMaxPageSize {
		pageSize = 20
	}
	orders, total, err := s.repo.MarketOrders(repository.MarketOrderQuery{Kind: kind, Status: status, Keyword: keyword, Disputed: disputed, Limit: pageSize, Offset: (page - 1) * pageSize})
	if err != nil {
		return nil, 0, err
	}
	items := make([]MarketOrderView, 0, len(orders))
	for _, order := range orders {
		view, err := s.marketOrderView(actor, order)
		if err != nil {
			return nil, 0, err
		}
		items = append(items, *view)
	}
	return items, total, nil
}

func (s *Service) AdminResolveMarketOrder(actor *model.User, orderID string, input MarketResolveInput) (*MarketOrderView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	action := strings.TrimSpace(input.Action)
	if action != "settle" && action != "refund" {
		return nil, BadAuthRequest("请选择结算或退回")
	}
	if strings.TrimSpace(input.Note) == "" {
		return nil, BadAuthRequest("争议处理必须填写理由")
	}
	order, err := s.repo.ResolveMarketOrder(orderID, actor.ID, action, strings.TrimSpace(input.Note), time.Now())
	if errors.Is(err, repository.ErrMarketAlreadySettled) {
		return nil, NewAppError(http.StatusConflict, "该争议已被处理，请刷新后查看")
	}
	if err != nil {
		return nil, err
	}
	if err := s.appendAdminAudit(actor, "marketplace.order.resolve", "market_order", orderID, "处理交易争议", map[string]any{
		"action": action, "note": strings.TrimSpace(input.Note),
	}); err != nil {
		return nil, err
	}
	return s.marketOrderView(actor, *order)
}

func (s *Service) AdminMarketplaceFeatured(actor *model.User) (*MarketAdminFeaturedView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	slots, err := s.repo.MarketFeaturedSlots()
	if err != nil {
		return nil, err
	}
	result := &MarketAdminFeaturedView{Slots: make([]MarketFeaturedSlotView, 0, len(slots))}
	for _, slot := range slots {
		item := MarketFeaturedSlotView{Placement: slot.Placement, ItemKind: slot.ItemKind, ItemID: slot.ItemID, Sort: slot.Sort}
		if slot.ItemKind == model.MarketFeaturedKindListing {
			if listing, err := s.repo.MarketListing(slot.ItemID); err == nil {
				item.Title, item.Status = listing.Title, string(listing.Status)
				item.CoverURL = s.marketListingResourceURL(listing.ID, listing.CurrentVersionID, "cover")
				item.PreviewURL = s.marketListingResourceURL(listing.ID, listing.CurrentVersionID, "preview")
				if listing.Status != model.MarketListingStatusApproved {
					item.Reason = "作品未审核通过或已下架"
				}
			} else {
				item.Reason = "作品不存在或已被删除"
			}
		} else if slot.ItemKind == model.MarketFeaturedKindRequest {
			if request, err := s.repo.MarketRequest(slot.ItemID); err == nil {
				item.Title, item.Status = request.Title, string(request.Status)
				if request.Status != model.MarketRequestStatusApproved {
					item.Reason = "需求未审核通过或已关闭"
				}
			} else {
				item.Reason = "需求不存在或已被删除"
			}
		}
		result.Slots = append(result.Slots, item)
	}
	return result, nil
}

func (s *Service) AdminSaveMarketplaceFeatured(actor *model.User, slots []MarketFeaturedSlotInput) (*MarketAdminFeaturedView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	saved := make([]model.MarketFeaturedSlot, 0, len(slots))
	seen := make(map[string]bool)
	for _, input := range slots {
		placement := strings.TrimSpace(input.Placement)
		if placement != "hero" && placement != "rail_script" && placement != "rail_request" && placement != "grid" {
			return nil, BadAuthRequest("未知的市场精选槽位")
		}
		if seen[placement+string(input.ItemKind)+input.ItemID] {
			continue
		}
		seen[placement+string(input.ItemKind)+input.ItemID] = true
		if input.ItemKind == model.MarketFeaturedKindListing {
			listing, err := s.repo.MarketListing(input.ItemID)
			if err != nil || listing.Status != model.MarketListingStatusApproved {
				return nil, BadAuthRequest("只能精选已审核通过的作品")
			}
			version, err := s.repo.MarketListingCurrentVersion(*listing)
			if err != nil {
				return nil, BadAuthRequest("作品当前版本不可用")
			}
			if placement == "hero" && (listing.Kind != model.MarketListingKindDrama || version.PreviewResourceID == "") {
				return nil, BadAuthRequest("首屏主推必须是带样片的已审核成品剧")
			}
			if placement == "rail_script" && listing.Kind != model.MarketListingKindScript {
				return nil, BadAuthRequest("右列剧本位只能选择剧本")
			}
		} else if input.ItemKind == model.MarketFeaturedKindRequest {
			request, err := s.repo.MarketRequest(input.ItemID)
			if err != nil || request.Status != model.MarketRequestStatusApproved {
				return nil, BadAuthRequest("只能精选已审核通过的制作需求")
			}
			if placement != "grid" && placement != "rail_request" {
				return nil, BadAuthRequest("需求只能放在制作需求位或作品网格")
			}
		} else {
			return nil, BadAuthRequest("未知的精选内容类型")
		}
		saved = append(saved, model.MarketFeaturedSlot{Placement: placement, ItemKind: input.ItemKind, ItemID: input.ItemID, Sort: input.Sort})
	}
	if err := s.repo.ReplaceMarketFeaturedSlots(actor.ID, saved); err != nil {
		return nil, err
	}
	if err := s.appendAdminAudit(actor, "marketplace.featured.update", "market_featured", "slots", "更新交易市场精选", slots); err != nil {
		return nil, err
	}
	return s.AdminMarketplaceFeatured(actor)
}

func (s *Service) AdminMarketLedger(actor *model.User, orderNo, userID string, status model.MarketOrderStatus, page, pageSize int) ([]MarketLedgerView, int64, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > marketplaceMaxPageSize {
		pageSize = 50
	}
	entries, total, err := s.repo.MarketLedgerEntries(repository.MarketLedgerQuery{OrderNo: orderNo, UserID: userID, OrderStatus: status, Limit: pageSize, Offset: (page - 1) * pageSize})
	if err != nil {
		return nil, 0, err
	}
	userIDs := make([]string, 0, len(entries))
	orderIDs := make([]string, 0, len(entries))
	for _, entry := range entries {
		userIDs = append(userIDs, entry.UserID)
		orderIDs = append(orderIDs, entry.MarketOrderID)
	}
	users := s.marketUsers(userIDs...)
	orders, _ := s.repo.MarketOrdersByIDs(orderIDs)
	items := make([]MarketLedgerView, 0, len(entries))
	for _, entry := range entries {
		item := MarketLedgerView{
			ID: entry.ID, UserID: entry.UserID, UserName: marketUserName(users, entry.UserID), Type: entry.Type,
			AmountMicrocredits: entry.AmountMicrocredits, AvailableDelta: entry.AvailableDeltaMicrocredits, ReservedDelta: entry.ReservedDeltaMicrocredits,
			AvailableAfter: entry.AvailableAfterMicrocredits, ReservedAfter: entry.ReservedAfterMicrocredits,
			MarketOrderID: entry.MarketOrderID, Note: entry.Note, CreatedAt: entry.CreatedAt,
		}
		if order, ok := orders[entry.MarketOrderID]; ok {
			item.OrderNo = order.OrderNo
		}
		items = append(items, item)
	}
	return items, total, nil
}

func (s *Service) AdminGrantMarketCredits(actor *model.User, input MarketGrantInput) (*model.CreditAccount, bool, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, false, err
	}
	userID := strings.TrimSpace(input.UserID)
	if userID == "" {
		return nil, false, BadAuthRequest("请选择发放账号")
	}
	if input.Amount <= 0 || input.Amount > marketplaceTrialGrantMax {
		return nil, false, BadAuthRequest("单次试点额度需在 1–100 积分之间")
	}
	if strings.TrimSpace(input.Reason) == "" {
		return nil, false, BadAuthRequest("请填写发放原因")
	}
	if _, err := s.repo.User(userID); err != nil {
		return nil, false, NotFound("账号不存在")
	}
	grantID := newID()
	account, granted, err := s.repo.GrantMarketCredits(userID, input.Amount, grantID, strings.TrimSpace(input.Reason), time.Now())
	if err != nil {
		return nil, false, err
	}
	if err := s.appendAdminAudit(actor, "marketplace.credits.grant", "user", userID, "发放交易市场试点额度", map[string]any{
		"grantId": grantID, "amountMicrocredits": input.Amount, "reason": strings.TrimSpace(input.Reason), "granted": granted,
	}); err != nil {
		return nil, false, err
	}
	return account, granted, nil
}

func (s *Service) AdminUpdateMarketPolicy(actor *model.User, paused bool) (MarketPolicy, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return MarketPolicy{}, err
	}
	return s.saveMarketPolicy(actor, paused)
}
