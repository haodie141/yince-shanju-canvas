package app

import (
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

// marketplaceBase 是所有市场动作的公共校验：登录、功能开启、试点额度暂停。
// 暂停只阻止新增交易，已有订单的交付、验收、争议与释放继续可用。
func (s *Service) marketplaceBase(user *model.User) error {
	if user == nil {
		return Unauthorized("请先登录")
	}
	return nil
}

func (s *Service) requireMarketOpen() error {
	policy, err := s.MarketPolicy()
	if err != nil {
		return err
	}
	if policy.Paused {
		return NewAppError(http.StatusServiceUnavailable, "交易市场暂停新交易，已有订单仍可继续履约")
	}
	return nil
}

func (s *Service) MarketPolicy() (MarketPolicy, error) {
	setting, err := s.repo.SystemSettingOptional(marketplacePolicySettingKey)
	if err != nil {
		return MarketPolicy{}, err
	}
	if setting == nil || strings.TrimSpace(setting.ValueJSON) == "" {
		// 未写入开关时按开放处理；真正的暂停必须由管理员显式保存。
		return MarketPolicy{}, nil
	}
	return decodeMarketJSON[MarketPolicy](setting.ValueJSON), nil
}

func (s *Service) saveMarketPolicy(actor *model.User, paused bool) (MarketPolicy, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return MarketPolicy{}, err
	}
	policy := MarketPolicy{Paused: paused, UpdatedBy: actor.ID, UpdatedAt: time.Now()}
	setting := model.SystemSetting{Key: marketplacePolicySettingKey, ValueJSON: encodeMarketJSON(policy), UpdatedBy: actor.ID}
	if err := s.repo.SaveSystemSetting(&setting); err != nil {
		return MarketPolicy{}, err
	}
	if err := s.appendAdminAudit(actor, "marketplace.policy.update", "system_setting", marketplacePolicySettingKey, "更新交易市场开关", policy); err != nil {
		return MarketPolicy{}, err
	}
	return policy, nil
}

func (s *Service) ownedResources(userID string, resources []MarketReferenceResource, imageOnly, videoOnly bool) error {
	for _, item := range resources {
		id := strings.TrimSpace(item.ResourceID)
		if id == "" {
			return BadAuthRequest("资源 ID 不能为空")
		}
		resource, err := s.repo.Resource(id)
		if err != nil {
			return BadAuthRequest("资源不存在或不可用")
		}
		if resource.UserID != userID || resource.Status != model.ResourceStatusReady {
			return Forbidden("只能使用自己已上传完成的资源")
		}
		if imageOnly && resource.Kind != "image" {
			return BadAuthRequest("封面必须是图片")
		}
		if videoOnly && resource.Kind != "video" {
			return BadAuthRequest("样片必须是视频")
		}
	}
	return nil
}

func (s *Service) marketUsers(ids ...string) map[string]model.User {
	seen := make(map[string]struct{}, len(ids))
	unique := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		unique = append(unique, id)
	}
	users, err := s.repo.UsersByIDs(unique)
	if err != nil {
		return map[string]model.User{}
	}
	return users
}

func marketUserName(users map[string]model.User, id string) string {
	user, ok := users[id]
	if !ok {
		return "用户"
	}
	if strings.TrimSpace(user.DisplayName) != "" {
		return user.DisplayName
	}
	return user.Username
}

func (s *Service) marketListingView(listing model.MarketListing, user *model.User, users map[string]model.User, detail bool) MarketListingView {
	view := MarketListingView{
		ID: listing.ID, SellerID: listing.SellerID, SellerName: marketUserName(users, listing.SellerID),
		Kind: listing.Kind, Status: listing.Status, Title: listing.Title, Summary: listing.Summary,
		PriceMicrocredits: listing.PriceMicrocredits, LicenseKind: listing.LicenseKind, CreatedAt: listing.CreatedAt, UpdatedAt: listing.UpdatedAt,
		Mine:    user != nil && user.ID == listing.SellerID,
		CanEdit: user != nil && user.ID == listing.SellerID && listing.Status != model.MarketListingStatusOffline,
	}
	isAdmin := user != nil && user.Role == model.UserRoleAdmin
	fullAccess := detail && (view.Mine || isAdmin)
	currentVersion, currentErr := s.repo.MarketListingCurrentVersion(listing)
	latestVersion, latestErr := s.repo.MarketListingLatestVersion(listing.ID)
	version := currentVersion
	if currentErr != nil && latestErr == nil {
		version = latestVersion
	}
	if detail && (view.Mine || isAdmin) && latestErr == nil {
		// 卖家编辑器和后台审核使用最新版本；公开展示仍使用已通过版本。
		version = latestVersion
	}
	if version != nil {
		view.Version, view.VersionID = version.Version, version.ID
		view.ReviewNote = version.ReviewNote
		view.CoverURL = s.marketListingResourceURL(listing.ID, version.ID, "cover")
		view.PreviewURL = s.marketListingResourceURL(listing.ID, version.ID, "preview")
		view.PreviewAvailable = version.PreviewResourceID != ""
		view.SampleAvailable = strings.TrimSpace(version.SampleText) != ""
		view.LicenseTerms = decodeMarketJSON[MarketLicenseTerms](version.LicenseTermsJSON)
		view.DramaMeta = decodeMarketJSON[MarketDramaMeta](version.DramaMetaJSON)
		if detail && (view.Mine || isAdmin) {
			view.Title, view.Summary = version.Title, version.Summary
			view.PriceMicrocredits = version.PriceMicrocredits
		}
		bundle, scope := marketScriptImportFromVersion(version)
		if bundle != nil {
			summary := marketScriptSummary(bundle)
			view.ScriptSummary = &summary
			if detail {
				if fullAccess {
					fullBundle := marketScriptBundleWithURLs(*bundle, func(resourceID string) string {
						return s.marketScriptAssetURL(listing.ID, version.ID, resourceID)
					})
					view.ScriptBundle = &fullBundle
					view.ScriptScope = scope
					_, publicSummary := marketScriptPublicBundle(*bundle, *scope, func(resourceID string) string {
						return s.marketScriptAssetURL(listing.ID, version.ID, resourceID)
					})
					view.ScriptPublicSummary = &publicSummary
					view.ScriptContent = version.ScriptContent
					view.SampleText = version.SampleText
					view.OutlineContent = version.OutlineContent
					view.CharactersContent = version.CharactersContent
					view.WorldContent = version.WorldContent
					view.SampleAvailable = strings.TrimSpace(version.SampleText) != ""
				} else {
					publicBundle, publicSummary := marketScriptPublicBundle(*bundle, *scope, func(resourceID string) string {
						return s.marketScriptAssetURL(listing.ID, version.ID, resourceID)
					})
					view.ScriptBundle = &publicBundle
					view.ScriptPublicSummary = &publicSummary
					// 结构化作品的未公开正文、标题和设定不能从旧字段泄露。
					view.ScriptContent = ""
					view.SampleText = ""
					view.OutlineContent = ""
					view.CharactersContent = ""
					view.WorldContent = ""
					_, publicSample, _, _, _ := marketScriptLegacyTexts(*bundle, *scope)
					view.SampleText = publicSample
					view.SampleAvailable = len(publicBundle.Chapters) > 0
				}
			} else {
				_, publicSample, _, _, _ := marketScriptLegacyTexts(*bundle, *scope)
				view.SampleAvailable = strings.TrimSpace(publicSample) != ""
				if scope != nil {
					_, publicSummary := marketScriptPublicBundle(*bundle, *scope, func(string) string { return "" })
					view.ScriptPublicSummary = &publicSummary
				}
			}
		} else if detail {
			view.SampleText = version.SampleText
			view.OutlineContent = version.OutlineContent
			view.CharactersContent = version.CharactersContent
			view.WorldContent = version.WorldContent
		}
		if detail && (view.Mine || isAdmin) {
			view.ScriptContent = version.ScriptContent
			view.RightsSource = version.RightsSource
			view.CoverResourceID, view.PreviewResourceID = version.CoverResourceID, version.PreviewResourceID
			view.RightsProofs = decodeMarketJSON[[]MarketReferenceResource](version.RightsProofIDsJSON)
			if view.RightsProofs == nil {
				view.RightsProofs = []MarketReferenceResource{}
			}
		}
	}
	if user != nil {
		if license, licenseErr := s.repo.MarketLicenseForListingBuyer(listing.ID, user.ID); licenseErr == nil {
			view.Licensed, view.LicenseID, view.OrderID = true, license.ID, license.OrderID
			if detail {
				licenseVersion, versionErr := s.repo.MarketListingVersion(license.ListingVersionID)
				if versionErr == nil {
					view.ScriptReadingVersion = licenseVersion.Version
					licenseBundle, licenseScope := marketScriptImportFromVersion(licenseVersion)
					if licenseBundle != nil {
						fullBundle := marketScriptBundleWithURLs(*licenseBundle, func(resourceID string) string {
							return s.marketScriptAssetURL(listing.ID, licenseVersion.ID, resourceID)
						})
						view.ScriptBundle = &fullBundle
						view.ScriptScope = nil
						summary := marketScriptSummary(licenseBundle)
						view.ScriptSummary = &summary
						view.ScriptPublicSummary = nil
						view.ScriptContent = licenseVersion.ScriptContent
						view.SampleText = licenseVersion.SampleText
						view.OutlineContent = licenseVersion.OutlineContent
						view.CharactersContent = licenseVersion.CharactersContent
						view.WorldContent = licenseVersion.WorldContent
						view.SampleAvailable = true
						_ = licenseScope
					} else {
						view.ScriptContent = licenseVersion.ScriptContent
					}
					if !view.Mine && !isAdmin {
						// 购买者阅读和下载固定到成交版本，不随卖家后续 V2 变化。
						view.Title, view.Summary = licenseVersion.Title, licenseVersion.Summary
						view.CoverURL = s.marketListingResourceURL(listing.ID, licenseVersion.ID, "cover")
						view.CoverResourceID = licenseVersion.CoverResourceID
						view.LicenseTerms = decodeMarketJSON[MarketLicenseTerms](licenseVersion.LicenseTermsJSON)
					}
				}
			}
		}
	}
	return view
}

func (s *Service) marketListingResourceURL(listingID, versionID, kind string) string {
	if versionID == "" {
		return ""
	}
	return "/api/marketplace/listings/" + listingID + "/" + kind + "?versionId=" + versionID
}

func (s *Service) MarketplaceListings(user *model.User, kind model.MarketListingKind, keyword, sort string, page, pageSize int) ([]MarketListingView, int64, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > marketplaceMaxPageSize {
		pageSize = 20
	}
	listings, total, err := s.repo.MarketListings(repository.MarketListingQuery{
		Kind: kind, Status: model.MarketListingStatusApproved, Keyword: keyword, Sort: sort, Limit: pageSize, Offset: (page - 1) * pageSize,
	})
	if err != nil {
		return nil, 0, err
	}
	users := s.marketUsers(userIDsOfListings(listings)...)
	items := make([]MarketListingView, 0, len(listings))
	for _, listing := range listings {
		items = append(items, s.marketListingView(listing, user, users, false))
	}
	return items, total, nil
}

func userIDsOfListings(listings []model.MarketListing) []string {
	ids := make([]string, 0, len(listings))
	for _, listing := range listings {
		ids = append(ids, listing.SellerID)
	}
	return ids
}

func (s *Service) MarketplaceListingDetail(user *model.User, id string) (*MarketListingView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	listing, err := s.repo.MarketListing(id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, NotFound("作品不存在")
	}
	if err != nil {
		return nil, err
	}
	if listing.Status != model.MarketListingStatusApproved && listing.SellerID != user.ID && user.Role != model.UserRoleAdmin {
		if _, licenseErr := s.repo.MarketLicenseForListingBuyer(listing.ID, user.ID); licenseErr != nil {
			return nil, NotFound("作品不存在或已下架")
		}
	}
	users := s.marketUsers(listing.SellerID)
	view := s.marketListingView(*listing, user, users, true)
	return &view, nil
}

func (s *Service) MarketplaceMyListings(user *model.User) ([]MarketListingView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	listings, _, err := s.repo.MarketListings(repository.MarketListingQuery{SellerID: user.ID, Limit: 100})
	if err != nil {
		return nil, err
	}
	users := s.marketUsers(user.ID)
	items := make([]MarketListingView, 0, len(listings))
	for _, listing := range listings {
		items = append(items, s.marketListingView(listing, user, users, true))
	}
	return items, nil
}

func marketListingStatusForSubmit(hasApproved bool) model.MarketListingStatus {
	if hasApproved {
		return model.MarketListingStatusApproved
	}
	return model.MarketListingStatusPending
}

func (s *Service) SaveMarketListing(user *model.User, listingID string, input MarketListingInput) (*MarketListingView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	if err := s.requireMarketOpen(); err != nil {
		return nil, err
	}
	kind := model.MarketListingKind(strings.TrimSpace(input.Kind))
	if kind != model.MarketListingKindScript && kind != model.MarketListingKindDrama {
		return nil, BadAuthRequest("请选择剧本或成品剧")
	}
	title := strings.TrimSpace(input.Title)
	if title == "" || utf8.RuneCountInString(title) > marketplaceListMaxRunes {
		return nil, BadAuthRequest("作品名称不能为空且不超过 160 字")
	}
	summary := strings.TrimSpace(input.Summary)
	if utf8.RuneCountInString(summary) > marketplaceSummaryMaxRunes {
		return nil, BadAuthRequest("简介过长")
	}
	now := time.Now()
	var listing model.MarketListing
	var currentVersion *model.MarketListingVersion
	existingOffline := false
	if listingID != "" {
		item, err := s.repo.MarketListing(listingID)
		if err != nil {
			return nil, NotFound("作品不存在")
		}
		if item.SellerID != user.ID {
			return nil, Forbidden("只能修改自己的作品")
		}
		listing = *item
		existingOffline = item.Status == model.MarketListingStatusOffline
		currentVersion, _ = s.repo.MarketListingCurrentVersion(listing)
	} else {
		listing = model.MarketListing{ID: newID(), SellerID: user.ID, Kind: kind, Status: model.MarketListingStatusDraft, CreatedAt: now}
	}
	if listing.Kind != kind {
		return nil, BadAuthRequest("已创建的作品类型不能修改")
	}
	if strings.TrimSpace(input.CoverResourceID) != "" {
		if err := s.ownedResources(user.ID, []MarketReferenceResource{{ResourceID: input.CoverResourceID}}, true, false); err != nil {
			return nil, err
		}
	}
	if input.Submit && strings.TrimSpace(input.CoverResourceID) == "" {
		return nil, BadAuthRequest("提交审核前请上传封面")
	}
	if strings.TrimSpace(input.PreviewResourceID) != "" {
		if err := s.ownedResources(user.ID, []MarketReferenceResource{{ResourceID: input.PreviewResourceID}}, false, true); err != nil {
			return nil, err
		}
	}
	proofs := make([]MarketReferenceResource, 0, len(input.RightsProofIDs))
	for _, id := range input.RightsProofIDs {
		proofs = append(proofs, MarketReferenceResource{ResourceID: id})
	}
	if len(proofs) > 0 {
		if err := s.ownedResources(user.ID, proofs, false, false); err != nil {
			return nil, err
		}
	}
	var scriptImport *MarketScriptImportInput
	if input.ScriptImport != nil {
		if kind != model.MarketListingKindScript {
			return nil, BadAuthRequest("只有剧本可以导入结构化 TXT")
		}
		normalized, err := s.normalizeMarketScriptImport(user, input.ScriptImport, input.Submit)
		if err != nil {
			return nil, err
		}
		scriptImport = normalized
		// 结构化脚本同时写回旧字段，供旧阅读路径、下载和导入草稿兼容使用。
		scriptContent, sampleText, outlineContent, charactersContent, worldContent := marketScriptLegacyTexts(normalized.Bundle, normalized.Scope)
		input.ScriptContent = scriptContent
		input.SampleText = sampleText
		input.OutlineContent = outlineContent
		input.CharactersContent = charactersContent
		input.WorldContent = worldContent
	}
	if input.Submit {
		if kind == model.MarketListingKindScript && strings.TrimSpace(input.ScriptContent) == "" {
			return nil, BadAuthRequest("提交审核前请填写完整剧本")
		}
		if strings.TrimSpace(input.RightsSource) == "" {
			return nil, BadAuthRequest("提交审核前请填写权利来源")
		}
		if kind == model.MarketListingKindScript && input.PriceMicrocredits <= 0 {
			return nil, BadAuthRequest("剧本积分价格必须大于 0")
		}
	}
	terms := input.LicenseTerms
	if kind == model.MarketListingKindScript {
		if terms.Kind != "" && terms.Kind != "non_exclusive" {
			return nil, BadAuthRequest("首版只支持非独家授权")
		}
		terms.Kind = "non_exclusive"
	}
	var latest model.MarketListingVersion
	versionNumber := 1
	if existing, err := s.repo.MarketListingLatestVersion(listing.ID); err == nil {
		latest = *existing
		versionNumber = latest.Version + 1
	}
	version := model.MarketListingVersion{
		ID: newID(), ListingID: listing.ID, Version: versionNumber, Status: model.MarketListingStatusDraft,
		Title: title, Summary: summary, CoverResourceID: input.CoverResourceID, PreviewResourceID: input.PreviewResourceID,
		SampleText: strings.TrimSpace(input.SampleText), ScriptContent: input.ScriptContent, PriceMicrocredits: input.PriceMicrocredits, RightsSource: strings.TrimSpace(input.RightsSource),
		OutlineContent: strings.TrimSpace(input.OutlineContent), CharactersContent: strings.TrimSpace(input.CharactersContent), WorldContent: strings.TrimSpace(input.WorldContent),
		RightsProofIDsJSON: encodeMarketJSON(proofs), DramaMetaJSON: encodeMarketJSON(input.DramaMeta), LicenseTermsJSON: encodeMarketJSON(terms),
		CreatedAt: now, UpdatedAt: now,
	}
	if scriptImport != nil {
		version.ScriptBundleJSON = encodeMarketJSON(scriptImport.Bundle)
		version.ScriptScopeJSON = encodeMarketJSON(scriptImport.Scope)
	}
	if input.Submit {
		version.Status = model.MarketListingStatusPending
		version.SubmittedAt = &now
	}
	listing.Status = model.MarketListingStatusDraft
	if currentVersion != nil {
		// 新版本待审期间继续展示已通过的旧版本；标题、封面和价格不能提前生效。
		listing.Status = model.MarketListingStatusApproved
		listing.Title, listing.Summary = currentVersion.Title, currentVersion.Summary
		listing.CoverResourceID, listing.PreviewResourceID = currentVersion.CoverResourceID, currentVersion.PreviewResourceID
		listing.PriceMicrocredits = currentVersion.PriceMicrocredits
		listing.LicenseKind = decodeMarketJSON[MarketLicenseTerms](currentVersion.LicenseTermsJSON).Kind
	}
	if input.Submit {
		listing.Status = marketListingStatusForSubmit(currentVersion != nil)
	}
	if existingOffline {
		// 管理员下架的作品必须经重新审核才能恢复，卖家编辑或提交都不能直接复活。
		listing.Status = model.MarketListingStatusOffline
	}
	if currentVersion == nil {
		listing.Title, listing.Summary = title, summary
		listing.CoverResourceID, listing.PreviewResourceID = input.CoverResourceID, input.PreviewResourceID
		listing.PriceMicrocredits = input.PriceMicrocredits
		listing.LicenseKind = terms.Kind
		if kind == model.MarketListingKindDrama {
			listing.LicenseKind = "inquiry"
		}
	}
	listing.UpdatedAt = now
	if err := s.repo.SaveMarketListing(&listing, &version); err != nil {
		return nil, err
	}
	users := s.marketUsers(user.ID)
	view := s.marketListingView(listing, user, users, true)
	return &view, nil
}

func (s *Service) MarketplaceRequests(user *model.User, mine bool, keyword string, page, pageSize int) ([]MarketRequestView, int64, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > marketplaceMaxPageSize {
		pageSize = 20
	}
	query := repository.MarketRequestQuery{Keyword: keyword, Limit: pageSize, Offset: (page - 1) * pageSize}
	if mine {
		query.BuyerID = user.ID
	} else {
		query.Status = model.MarketRequestStatusApproved
	}
	requests, total, err := s.repo.MarketRequests(query)
	if err != nil {
		return nil, 0, err
	}
	items, err := s.marketRequestViews(user, requests, mine)
	return items, total, err
}

func (s *Service) marketRequestViews(user *model.User, requests []model.MarketRequest, detail bool) ([]MarketRequestView, error) {
	ids := make([]string, 0, len(requests))
	buyerIDs := make([]string, 0, len(requests))
	for _, request := range requests {
		ids = append(ids, request.ID)
		buyerIDs = append(buyerIDs, request.BuyerID)
	}
	counts, err := s.repo.MarketApplicationCounts(ids)
	if err != nil {
		return nil, err
	}
	users := s.marketUsers(buyerIDs...)
	items := make([]MarketRequestView, 0, len(requests))
	for _, request := range requests {
		view := MarketRequestView{
			ID: request.ID, BuyerID: request.BuyerID, BuyerName: marketUserName(users, request.BuyerID),
			Status: request.Status, Version: request.Version, Title: request.Title, Summary: request.Summary, Category: request.Category,
			DeliverableSpec: request.DeliverableSpec, DurationDays: request.DurationDays, RevisionScope: request.RevisionScope,
			BudgetMicrocredits: request.BudgetMicrocredits, ApplicationCount: counts[request.ID], SelectedOrderID: request.SelectedOrderID,
			CreatedAt: request.CreatedAt, UpdatedAt: request.UpdatedAt, Mine: user != nil && user.ID == request.BuyerID,
			CanApply:   user != nil && user.ID != request.BuyerID && request.Status == model.MarketRequestStatusApproved,
			CanEdit:    user != nil && user.ID == request.BuyerID && (request.Status == model.MarketRequestStatusDraft || request.Status == model.MarketRequestStatusPending || request.Status == model.MarketRequestStatusRejected),
			ReviewNote: request.ReviewNote,
		}
		refs := decodeMarketJSON[[]MarketReferenceResource](request.ReferenceResourceIDsJSON)
		if refs == nil {
			refs = []MarketReferenceResource{}
		}
		for index := range refs {
			refs[index].URL = "/api/marketplace/requests/" + request.ID + "/references/" + refs[index].ResourceID
		}
		view.ReferenceResources = refs
		if user != nil && user.ID != request.BuyerID {
			if application, appErr := s.repo.MarketApplicationBySeller(request.ID, user.ID); appErr == nil {
				appView := MarketApplicationView{ID: application.ID, RequestID: application.RequestID, SellerID: application.SellerID, SellerName: marketUserName(users, application.SellerID), Message: application.Message, Status: application.Status, CreatedAt: application.CreatedAt}
				view.MyApplication = &appView
			}
		}
		if detail && view.Mine && strings.TrimSpace(request.ConfidentialNotes) != "" {
			// 保密附件说明只对需求方本人展示。
			view.Summary = strings.TrimSpace(view.Summary)
		}
		items = append(items, view)
	}
	return items, nil
}

func (s *Service) MarketRequestDetail(user *model.User, id string) (*MarketRequestView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	request, err := s.repo.MarketRequest(id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, NotFound("需求不存在")
	}
	if err != nil {
		return nil, err
	}
	if request.Status != model.MarketRequestStatusApproved && request.BuyerID != user.ID && user.Role != model.UserRoleAdmin {
		return nil, NotFound("需求不存在或未开放")
	}
	views, err := s.marketRequestViews(user, []model.MarketRequest{*request}, true)
	if err != nil {
		return nil, err
	}
	return &views[0], nil
}

func (s *Service) SaveMarketRequest(user *model.User, requestID string, input MarketRequestInput) (*MarketRequestView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	if err := s.requireMarketOpen(); err != nil {
		return nil, err
	}
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return nil, BadAuthRequest("请填写需求标题")
	}
	if input.BudgetMicrocredits <= 0 {
		return nil, BadAuthRequest("预算必须大于 0")
	}
	if input.DurationDays <= 0 || input.DurationDays > 365 {
		return nil, BadAuthRequest("工期需在 1–365 天")
	}
	if len(input.ReferenceResources) > 0 {
		if err := s.ownedResources(user.ID, input.ReferenceResources, false, false); err != nil {
			return nil, err
		}
	}
	now := time.Now()
	var request model.MarketRequest
	if requestID != "" {
		item, err := s.repo.MarketRequest(requestID)
		if err != nil {
			return nil, NotFound("需求不存在")
		}
		if item.BuyerID != user.ID {
			return nil, Forbidden("只能修改自己的需求")
		}
		if item.Status == model.MarketRequestStatusAwarded || item.Status == model.MarketRequestStatusClosed {
			return nil, NewAppError(http.StatusConflict, "该需求已成交或已关闭，不能修改")
		}
		request = *item
		request.Version++
	} else {
		request = model.MarketRequest{ID: newID(), BuyerID: user.ID, Status: model.MarketRequestStatusDraft, Version: 1, CreatedAt: now}
	}
	request.Title, request.Summary, request.Category = title, strings.TrimSpace(input.Summary), strings.TrimSpace(input.Category)
	request.DeliverableSpec, request.DurationDays, request.RevisionScope = strings.TrimSpace(input.DeliverableSpec), input.DurationDays, strings.TrimSpace(input.RevisionScope)
	request.BudgetMicrocredits, request.ConfidentialNotes = input.BudgetMicrocredits, strings.TrimSpace(input.ConfidentialNotes)
	request.ReferenceResourceIDsJSON = encodeMarketJSON(input.ReferenceResources)
	request.Status = model.MarketRequestStatusDraft
	if input.Submit {
		request.Status = model.MarketRequestStatusPending
	}
	request.UpdatedAt = now
	if err := s.repo.SaveMarketRequest(&request); err != nil {
		return nil, err
	}
	views, err := s.marketRequestViews(user, []model.MarketRequest{request}, true)
	if err != nil {
		return nil, err
	}
	return &views[0], nil
}

func (s *Service) ApplyMarketRequest(user *model.User, requestID string, input MarketApplicationInput) (*MarketApplicationView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	if err := s.requireMarketOpen(); err != nil {
		return nil, err
	}
	request, err := s.repo.MarketRequest(requestID)
	if err != nil {
		return nil, NotFound("需求不存在")
	}
	if request.Status != model.MarketRequestStatusApproved {
		return nil, NewAppError(http.StatusConflict, "该需求当前不接受新的申请")
	}
	if request.BuyerID == user.ID {
		return nil, BadAuthRequest("不能申请自己发布的需求")
	}
	if len(input.PortfolioResources) > 0 {
		if err := s.ownedResources(user.ID, input.PortfolioResources, false, false); err != nil {
			return nil, err
		}
	}
	if existing, err := s.repo.MarketApplicationBySeller(request.ID, user.ID); err == nil {
		return &MarketApplicationView{ID: existing.ID, RequestID: existing.RequestID, SellerID: existing.SellerID, Message: existing.Message, Status: existing.Status, CreatedAt: existing.CreatedAt}, nil
	}
	now := time.Now()
	application := model.MarketApplication{
		ID: newID(), RequestID: request.ID, SellerID: user.ID, Message: strings.TrimSpace(input.Message),
		PortfolioResourceIDsJSON: encodeMarketJSON(input.PortfolioResources), Status: model.MarketApplicationStatusPending, CreatedAt: now, UpdatedAt: now,
	}
	if err := s.repo.SaveMarketApplication(&application); err != nil {
		return nil, err
	}
	return &MarketApplicationView{ID: application.ID, RequestID: application.RequestID, SellerID: application.SellerID, Message: application.Message, Status: application.Status, CreatedAt: application.CreatedAt}, nil
}

func (s *Service) MarketRequestApplications(user *model.User, requestID string) ([]MarketApplicationView, error) {
	request, err := s.repo.MarketRequest(requestID)
	if err != nil {
		return nil, NotFound("需求不存在")
	}
	if request.BuyerID != user.ID && user.Role != model.UserRoleAdmin {
		return nil, Forbidden("只能查看自己需求下的申请")
	}
	applications, err := s.repo.MarketApplications(requestID)
	if err != nil {
		return nil, err
	}
	users := s.marketUsers(userIDsOfApplications(applications)...)
	items := make([]MarketApplicationView, 0, len(applications))
	for _, application := range applications {
		items = append(items, MarketApplicationView{ID: application.ID, RequestID: application.RequestID, SellerID: application.SellerID, SellerName: marketUserName(users, application.SellerID), Message: application.Message, Status: application.Status, CreatedAt: application.CreatedAt})
	}
	return items, nil
}

func userIDsOfApplications(items []model.MarketApplication) []string {
	ids := make([]string, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.SellerID)
	}
	return ids
}

func (s *Service) SelectMarketApplication(user *model.User, requestID, applicationID string) (*MarketOrderView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	if err := s.requireMarketOpen(); err != nil {
		return nil, err
	}
	request, err := s.repo.MarketRequest(requestID)
	if err != nil {
		return nil, NotFound("需求不存在")
	}
	if request.BuyerID != user.ID {
		return nil, Forbidden("只能为自己的需求选择接单人")
	}
	orderID := newID()
	order, err := s.repo.SelectMarketApplication(request.ID, applicationID, orderID, time.Now())
	if errors.Is(err, repository.ErrInsufficientCredits) {
		return nil, NewAppError(http.StatusConflict, "可用积分不足，请先补充试点额度或重新选择")
	}
	if errors.Is(err, repository.ErrMarketOrderState) || errors.Is(err, repository.ErrMarketAlreadyAwarded) {
		return nil, NewAppError(http.StatusConflict, "该需求已被选定或状态已变化，请刷新后重试")
	}
	if err != nil {
		return nil, err
	}
	view, err := s.MarketOrderDetail(user, order.ID)
	if err != nil {
		return nil, err
	}
	return view, nil
}

func (s *Service) MarketOrders(user *model.User, role string, keyword string, page, pageSize int) ([]MarketOrderView, int64, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > marketplaceMaxPageSize {
		pageSize = 20
	}
	query := repository.MarketOrderQuery{Keyword: keyword, Limit: pageSize, Offset: (page - 1) * pageSize}
	switch role {
	case "buyer":
		query.BuyerID = user.ID
	case "seller":
		query.SellerID = user.ID
	default:
		query.UserID = user.ID
	}
	orders, total, err := s.repo.MarketOrders(query)
	if err != nil {
		return nil, 0, err
	}
	items := make([]MarketOrderView, 0, len(orders))
	for _, order := range orders {
		view, err := s.marketOrderView(user, order)
		if err != nil {
			return nil, 0, err
		}
		items = append(items, *view)
	}
	return items, total, nil
}

func (s *Service) MarketOrderDetail(user *model.User, orderID string) (*MarketOrderView, error) {
	order, err := s.repo.MarketOrder(orderID)
	if err != nil {
		return nil, NotFound("订单不存在")
	}
	if order.BuyerID != user.ID && order.SellerID != user.ID && user.Role != model.UserRoleAdmin {
		return nil, Forbidden("无权查看该订单")
	}
	return s.marketOrderView(user, *order)
}

func (s *Service) marketOrderView(user *model.User, order model.MarketOrder) (*MarketOrderView, error) {
	users := s.marketUsers(order.BuyerID, order.SellerID)
	view := MarketOrderView{
		ID: order.ID, OrderNo: order.OrderNo, Kind: order.Kind, Status: order.Status, BuyerID: order.BuyerID, BuyerName: marketUserName(users, order.BuyerID),
		SellerID: order.SellerID, SellerName: marketUserName(users, order.SellerID), AmountMicrocredits: order.AmountMicrocredits,
		DeliveryCount: order.DeliveryCount, RevisionNote: order.RevisionNote, DisputeReason: order.DisputeReason,
		ResolutionAction: order.ResolutionAction, ResolutionNote: order.ResolutionNote, CreatedAt: order.CreatedAt, UpdatedAt: order.UpdatedAt,
	}
	view.Snapshot = decodeMarketJSON[map[string]any](order.SnapshotJSON)
	if title, ok := view.Snapshot["title"].(string); ok {
		view.Title = title
	}
	deliveries, err := s.repo.MarketDeliveries(order.ID)
	if err != nil {
		return nil, err
	}
	view.Deliveries = make([]MarketDeliveryView, 0, len(deliveries))
	for _, delivery := range deliveries {
		item := MarketDeliveryView{ID: delivery.ID, Version: delivery.Version, Kind: delivery.Kind, Note: delivery.Note, Content: delivery.Content, CreatedAt: delivery.CreatedAt}
		item.Resources = decodeMarketJSON[[]MarketReferenceResource](delivery.ResourceIDsJSON)
		if item.Resources == nil {
			item.Resources = []MarketReferenceResource{}
		}
		for index := range item.Resources {
			item.Resources[index].URL = "/api/marketplace/orders/" + order.ID + "/deliveries/" + delivery.ID + "/resources/" + item.Resources[index].ResourceID
		}
		view.Deliveries = append(view.Deliveries, item)
	}
	if license, licenseErr := s.repo.MarketLicenseByOrder(order.ID); licenseErr == nil {
		view.License = s.marketLicenseView(*license)
	}
	isBuyer, isSeller := user != nil && user.ID == order.BuyerID, user != nil && user.ID == order.SellerID
	view.CanDeliver = isSeller && (order.Status == model.MarketOrderStatusPendingDelivery || order.Status == model.MarketOrderStatusRevision)
	view.CanAccept = isBuyer && order.Status == model.MarketOrderStatusPendingAcceptance
	view.CanRevise = isBuyer && order.Status == model.MarketOrderStatusPendingAcceptance
	view.CanDispute = (isBuyer || isSeller) && (order.Status == model.MarketOrderStatusPendingDelivery || order.Status == model.MarketOrderStatusPendingAcceptance || order.Status == model.MarketOrderStatusRevision)
	view.CanCancel = (isBuyer || isSeller) && (order.Status == model.MarketOrderStatusPendingDelivery || order.Status == model.MarketOrderStatusRevision)
	view.CanResolve = user != nil && user.Role == model.UserRoleAdmin && order.Status == model.MarketOrderStatusDisputed
	view.CanImport = isBuyer && view.License != nil && view.License.ImportProjectID == ""
	return &view, nil
}

func (s *Service) marketLicenseView(license model.MarketLicense) *MarketLicenseView {
	view := &MarketLicenseView{
		ID: license.ID, OrderID: license.OrderID, ListingID: license.ListingID, ListingVersionID: license.ListingVersionID,
		Terms: decodeMarketJSON[MarketLicenseTerms](license.TermsJSON), ImportProjectID: license.ImportProjectID,
		ImportedAt: license.ImportedAt, CreatedAt: license.CreatedAt,
	}
	if listing, err := s.repo.MarketListing(license.ListingID); err == nil {
		view.Title = listing.Title
	}
	return view
}

func (s *Service) DeliverMarketOrder(user *model.User, orderID string, input MarketDeliveryInput) (*MarketOrderView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	order, err := s.repo.MarketOrder(orderID)
	if err != nil {
		return nil, NotFound("订单不存在")
	}
	if order.SellerID != user.ID {
		return nil, Forbidden("只有接单方可以提交交付")
	}
	kind := model.MarketDeliveryKind(strings.TrimSpace(input.Kind))
	if kind == "" {
		kind = model.MarketDeliveryKindText
	}
	if kind != model.MarketDeliveryKindText && kind != model.MarketDeliveryKindFile && kind != model.MarketDeliveryKindProject {
		return nil, BadAuthRequest("不支持的交付类型")
	}
	if strings.TrimSpace(input.Content) == "" && len(input.Resources) == 0 {
		return nil, BadAuthRequest("请提交交付说明或文件")
	}
	if len(input.Resources) > 0 {
		if err := s.ownedResources(user.ID, input.Resources, false, false); err != nil {
			return nil, err
		}
	}
	_, updated, err := s.repo.DeliverMarketOrder(order.ID, user.ID, kind, strings.TrimSpace(input.Note), input.Content, encodeMarketJSON(input.Resources), time.Now())
	if errors.Is(err, repository.ErrMarketOrderState) {
		return nil, NewAppError(http.StatusConflict, "订单状态已变化，请刷新后重试")
	}
	if err != nil {
		return nil, err
	}
	return s.marketOrderView(user, *updated)
}

func (s *Service) AcceptMarketOrder(user *model.User, orderID string) (*MarketOrderView, error) {
	order, err := s.repo.AcceptMarketOrder(orderID, user.ID, time.Now())
	if errors.Is(err, repository.ErrMarketOrderState) {
		return nil, NewAppError(http.StatusConflict, "订单状态已变化或无权验收，请刷新后重试")
	}
	if err != nil {
		return nil, err
	}
	return s.marketOrderView(user, *order)
}

func (s *Service) ReviseMarketOrder(user *model.User, orderID, note string) (*MarketOrderView, error) {
	if strings.TrimSpace(note) == "" {
		return nil, BadAuthRequest("请填写需要返修的内容")
	}
	order, err := s.repo.RequestRevisionMarketOrder(orderID, user.ID, strings.TrimSpace(note), time.Now())
	if errors.Is(err, repository.ErrMarketOrderState) {
		return nil, NewAppError(http.StatusConflict, "订单状态已变化或无权发起返修，请刷新后重试")
	}
	if err != nil {
		return nil, err
	}
	return s.marketOrderView(user, *order)
}

func (s *Service) CancelMarketOrder(user *model.User, orderID, reason string) (*MarketOrderView, error) {
	order, err := s.repo.CancelMarketOrder(orderID, user.ID, strings.TrimSpace(reason), time.Now())
	if errors.Is(err, repository.ErrMarketOrderState) {
		return nil, NewAppError(http.StatusConflict, "订单当前状态不能取消，请刷新后重试")
	}
	if err != nil {
		return nil, err
	}
	return s.marketOrderView(user, *order)
}

func (s *Service) DisputeMarketOrder(user *model.User, orderID, reason string) (*MarketOrderView, error) {
	if strings.TrimSpace(reason) == "" {
		return nil, BadAuthRequest("请填写争议原因")
	}
	order, err := s.repo.DisputeMarketOrder(orderID, user.ID, strings.TrimSpace(reason), time.Now())
	if errors.Is(err, repository.ErrMarketOrderState) {
		return nil, NewAppError(http.StatusConflict, "订单当前状态不能发起争议，请刷新后重试")
	}
	if err != nil {
		return nil, err
	}
	return s.marketOrderView(user, *order)
}

func (s *Service) PurchaseMarketListing(user *model.User, listingID, idempotencyKey string) (*MarketOrderView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	if err := s.requireMarketOpen(); err != nil {
		return nil, err
	}
	listing, err := s.repo.MarketListing(listingID)
	if err != nil {
		return nil, NotFound("作品不存在")
	}
	if listing.Status != model.MarketListingStatusApproved {
		return nil, BadAuthRequest("该作品当前不可购买")
	}
	if listing.Kind != model.MarketListingKindScript {
		return nil, BadAuthRequest("成品剧首版请通过询价联系卖方")
	}
	if listing.SellerID == user.ID {
		return nil, BadAuthRequest("不能购买自己上架的作品")
	}
	version, err := s.repo.MarketListingCurrentVersion(*listing)
	if err != nil {
		return nil, BadAuthRequest("作品版本不可用")
	}
	if listing.PriceMicrocredits <= 0 {
		return nil, BadAuthRequest("作品价格未配置")
	}
	key := strings.TrimSpace(idempotencyKey)
	if key == "" {
		key = newID()
	}
	now := time.Now()
	order := model.MarketOrder{
		ID: newID(), Kind: model.MarketOrderKindScript, BuyerID: user.ID, SellerID: listing.SellerID,
		ListingID: listing.ID, ListingVersionID: version.ID, AmountMicrocredits: listing.PriceMicrocredits,
		IdempotencyKey: "market-purchase:" + key,
		SnapshotJSON: encodeMarketJSON(map[string]any{
			"listingId": listing.ID, "versionId": version.ID, "title": version.Title, "priceMicrocredits": listing.PriceMicrocredits,
			"licenseTerms": decodeMarketJSON[MarketLicenseTerms](version.LicenseTermsJSON), "summary": version.Summary, "coverResourceId": version.CoverResourceID,
		}),
		CreatedAt: now, UpdatedAt: now,
	}
	license := model.MarketLicense{ID: newID(), TermsJSON: version.LicenseTermsJSON, SnapshotJSON: order.SnapshotJSON}
	saved, savedLicense, _, err := s.repo.PurchaseMarketListing(order, license, now)
	if errors.Is(err, repository.ErrInsufficientCredits) {
		return nil, NewAppError(http.StatusConflict, "可用积分不足，请先充值或领取试点额度")
	}
	if errors.Is(err, repository.ErrMarketOwnTrade) {
		return nil, BadAuthRequest("不能购买自己上架的作品")
	}
	if errors.Is(err, repository.ErrMarketIdempotency) {
		return nil, NewAppError(http.StatusConflict, "同一请求已提交过不同内容，请刷新后重试")
	}
	if err != nil {
		return nil, err
	}
	_ = savedLicense
	return s.MarketOrderDetail(user, saved.ID)
}

func (s *Service) MarketLicenseDetail(user *model.User, licenseID string) (*MarketLicenseView, error) {
	license, err := s.repo.MarketLicense(licenseID)
	if err != nil {
		return nil, NotFound("授权凭证不存在")
	}
	if license.BuyerID != user.ID && user.Role != model.UserRoleAdmin {
		return nil, Forbidden("无权查看该授权")
	}
	return s.marketLicenseView(*license), nil
}

func (s *Service) MarketLicenseContent(user *model.User, licenseID string) (*model.MarketLicense, string, error) {
	license, err := s.repo.MarketLicense(licenseID)
	if err != nil {
		return nil, "", NotFound("授权凭证不存在")
	}
	if license.BuyerID != user.ID {
		return nil, "", Forbidden("只有购买者可以读取完整剧本")
	}
	version, err := s.repo.MarketListingVersion(license.ListingVersionID)
	if err != nil {
		return nil, "", BadAuthRequest("授权版本不可用")
	}
	content := version.ScriptContent
	if bundle, _ := marketScriptImportFromVersion(version); bundle != nil {
		parts := make([]string, 0, len(bundle.Chapters))
		for index := range bundle.Chapters {
			text := strings.TrimSpace(bundle.Chapters[index].Text)
			if text == "" {
				continue
			}
			parts = append(parts, marketScriptChapterLabel(bundle.Chapters[index])+"\n\n"+text)
		}
		if joined := strings.TrimSpace(strings.Join(parts, "\n\n")); joined != "" {
			content = joined
		}
	}
	return license, content, nil
}

var marketChapterHeading = regexp.MustCompile(`(?m)^第[0-9一二三四五六七八九十百零]+[集章]`)

func splitMarketScriptChapters(content string) []DramaChapterInput {
	content = strings.TrimSpace(strings.ReplaceAll(content, "\r\n", "\n"))
	if content == "" {
		return nil
	}
	locs := marketChapterHeading.FindAllStringIndex(content, -1)
	if len(locs) <= 1 {
		return []DramaChapterInput{{Title: "完整剧本", Text: content}}
	}
	chapters := make([]DramaChapterInput, 0, len(locs))
	for index, loc := range locs {
		end := len(content)
		if index+1 < len(locs) {
			end = locs[index+1][0]
		}
		text := strings.TrimSpace(content[loc[0]:end])
		title := strings.TrimSpace(content[loc[0]:loc[1]])
		chapters = append(chapters, DramaChapterInput{Title: title, Text: text})
	}
	return chapters
}

// ImportMarketLicense 把已购剧本导入买方私有短剧草稿。重复请求返回已建档项目，不重复创建。
func (s *Service) ImportMarketLicense(user *model.User, licenseID string) (*MarketLicenseView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	license, content, err := s.MarketLicenseContent(user, licenseID)
	if err != nil {
		return nil, err
	}
	if license.ImportProjectID != "" {
		view, err := s.MarketLicenseDetail(user, licenseID)
		return view, err
	}
	chapters := splitMarketScriptChapters(content)
	if version, versionErr := s.repo.MarketListingVersion(license.ListingVersionID); versionErr == nil {
		if bundle, _ := marketScriptImportFromVersion(version); bundle != nil {
			if structured := marketScriptImportChapters(bundle); len(structured) > 0 {
				chapters = structured
			}
		}
	}
	if len(chapters) == 0 {
		return nil, BadAuthRequest("该授权没有可导入的剧本正文")
	}
	now := time.Now()
	projectID := newID()
	settings := encodeMarketJSON(map[string]any{
		"aspectRatio": "9:16", "episodeMode": "chapter", "chaptersPerEpisode": 1,
		"mediaMode": "manual", "reviewMode": "sample", "language": "中文普通话",
	})
	project := model.Project{
		ID: projectID, UserID: user.ID, Name: marketImportName(*license, chapters), Type: "short-drama", AspectRatio: "9:16",
		SourceType: "script", Status: model.ProjectStatusActive, Revision: 1, CreatedAt: now, UpdatedAt: now,
	}
	units := make([]model.ProjectUnit, 0, len(chapters))
	episodes := make([]model.DramaEpisode, 0, len(chapters))
	for index, chapter := range chapters {
		title := strings.TrimSpace(chapter.Title)
		if title == "" {
			title = fmt.Sprintf("第 %d 集", index+1)
		}
		unit := model.ProjectUnit{ID: newID(), ProjectID: projectID, Kind: model.ProjectUnitKindChapter, Title: truncateRunes(title, 200), SourceText: chapter.Text, WordCount: utf8.RuneCountInString(chapter.Text), Status: model.ProjectUnitStatusReady, Position: index, CreatedAt: now, UpdatedAt: now}
		units = append(units, unit)
		episodes = append(episodes, newDramaChapterEpisode(projectID, index+1, unit, "script", now))
	}
	production := model.DramaProduction{
		ProjectID: projectID, UserID: user.ID, Status: model.DramaStatusDraft, Stage: model.DramaStageBible,
		SettingsJSON: settings, BudgetMicrocredits: 0, PlanCursor: len(chapters), PlanDone: true, Revision: 1, CreatedAt: now, UpdatedAt: now,
		DraftJSON: encodeMarketJSON(DramaDraftForm{SourceText: content}),
	}
	if err := s.repo.CreateDramaProject(&project, units, &production, episodes...); err != nil {
		if errors.Is(err, repository.ErrProjectNameConflict) {
			suffix := strings.TrimPrefix(license.OrderID, "MK")
			if len(suffix) > 6 {
				suffix = suffix[:6]
			}
			project.Name = truncateRunes(project.Name+" · "+suffix, 120)
			if retryErr := s.repo.CreateDramaProject(&project, units, &production, episodes...); retryErr != nil {
				return nil, retryErr
			}
		} else {
			return nil, err
		}
	}
	if err := s.repo.UpdateMarketLicenseImport(license.ID, projectID, now); err != nil {
		return nil, err
	}
	return s.MarketLicenseDetail(user, licenseID)
}

func marketImportName(license model.MarketLicense, chapters []DramaChapterInput) string {
	title := "已购剧本"
	if len(chapters) > 0 && strings.TrimSpace(chapters[0].Title) != "" {
		title = strings.TrimSpace(chapters[0].Title) + " · 授权剧本"
	}
	return truncateRunes(title, 120)
}

func (s *Service) MarketInquiries(user *model.User, role string) ([]MarketInquiryView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	query := repository.MarketInquiryQuery{UserID: user.ID, Limit: 100}
	if role == "seller" {
		query.SellerID, query.UserID = user.ID, ""
	}
	inquiries, _, err := s.repo.MarketInquiries(query)
	if err != nil {
		return nil, err
	}
	userMap := s.marketUsers(append(userIDsOfInquiries(inquiries), user.ID)...)
	items := make([]MarketInquiryView, 0, len(inquiries))
	for _, inquiry := range inquiries {
		view := MarketInquiryView{
			ID: inquiry.ID, ListingID: inquiry.ListingID, BuyerID: inquiry.BuyerID, BuyerName: marketUserName(userMap, inquiry.BuyerID),
			SellerID: inquiry.SellerID, SellerName: marketUserName(userMap, inquiry.SellerID), Region: inquiry.Region, Purpose: inquiry.Purpose,
			TimeRange: inquiry.TimeRange, Message: inquiry.Message, Status: inquiry.Status, Reply: inquiry.Reply, RepliedAt: inquiry.RepliedAt,
			CreatedAt: inquiry.CreatedAt, Mine: inquiry.BuyerID == user.ID, CanReply: inquiry.SellerID == user.ID && inquiry.Status == model.MarketInquiryStatusOpen,
			CanClose: (inquiry.BuyerID == user.ID || inquiry.SellerID == user.ID) && inquiry.Status != model.MarketInquiryStatusClosed,
		}
		if listing, err := s.repo.MarketListing(inquiry.ListingID); err == nil {
			view.ListingTitle = listing.Title
		}
		items = append(items, view)
	}
	return items, nil
}

func userIDsOfInquiries(items []model.MarketInquiry) []string {
	ids := make([]string, 0, len(items)*2)
	for _, item := range items {
		ids = append(ids, item.BuyerID, item.SellerID)
	}
	return ids
}

func (s *Service) CreateMarketInquiry(user *model.User, listingID string, input MarketInquiryInput) (*MarketInquiryView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	if err := s.requireMarketOpen(); err != nil {
		return nil, err
	}
	listing, err := s.repo.MarketListing(listingID)
	if err != nil || listing.Status != model.MarketListingStatusApproved || listing.Kind != model.MarketListingKindDrama {
		return nil, BadAuthRequest("该成品剧当前不接受询价")
	}
	if listing.SellerID == user.ID {
		return nil, BadAuthRequest("不能询价自己的作品")
	}
	if strings.TrimSpace(input.Message) == "" {
		return nil, BadAuthRequest("请填写询价内容")
	}
	now := time.Now()
	inquiry := model.MarketInquiry{
		ID: newID(), ListingID: listing.ID, BuyerID: user.ID, SellerID: listing.SellerID,
		Region: strings.TrimSpace(input.Region), Purpose: strings.TrimSpace(input.Purpose), TimeRange: strings.TrimSpace(input.TimeRange),
		Message: strings.TrimSpace(input.Message), Status: model.MarketInquiryStatusOpen, CreatedAt: now, UpdatedAt: now,
	}
	if err := s.repo.SaveMarketInquiry(&inquiry); err != nil {
		return nil, err
	}
	return &MarketInquiryView{ID: inquiry.ID, ListingID: inquiry.ListingID, ListingTitle: listing.Title, BuyerID: inquiry.BuyerID, SellerID: inquiry.SellerID, Region: inquiry.Region, Purpose: inquiry.Purpose, TimeRange: inquiry.TimeRange, Message: inquiry.Message, Status: inquiry.Status, CreatedAt: inquiry.CreatedAt, Mine: true}, nil
}

func (s *Service) ReplyMarketInquiry(user *model.User, inquiryID, reply string) (*MarketInquiryView, error) {
	inquiry, err := s.repo.MarketInquiry(inquiryID)
	if err != nil {
		return nil, NotFound("询价不存在")
	}
	if inquiry.SellerID != user.ID {
		return nil, Forbidden("只有卖方可以回复询价")
	}
	if strings.TrimSpace(reply) == "" {
		return nil, BadAuthRequest("请填写回复内容")
	}
	now := time.Now()
	inquiry.Reply, inquiry.Status, inquiry.RepliedBy, inquiry.RepliedAt = strings.TrimSpace(reply), model.MarketInquiryStatusReplied, user.ID, &now
	inquiry.UpdatedAt = now
	if err := s.repo.SaveMarketInquiry(inquiry); err != nil {
		return nil, err
	}
	return &MarketInquiryView{ID: inquiry.ID, ListingID: inquiry.ListingID, BuyerID: inquiry.BuyerID, SellerID: inquiry.SellerID, Region: inquiry.Region, Purpose: inquiry.Purpose, TimeRange: inquiry.TimeRange, Message: inquiry.Message, Status: inquiry.Status, Reply: inquiry.Reply, RepliedAt: inquiry.RepliedAt, CreatedAt: inquiry.CreatedAt, CanClose: true}, nil
}

func (s *Service) CloseMarketInquiry(user *model.User, inquiryID string) error {
	inquiry, err := s.repo.MarketInquiry(inquiryID)
	if err != nil {
		return NotFound("询价不存在")
	}
	if inquiry.BuyerID != user.ID && inquiry.SellerID != user.ID {
		return Forbidden("无权关闭该询价")
	}
	inquiry.Status, inquiry.UpdatedAt = model.MarketInquiryStatusClosed, time.Now()
	return s.repo.SaveMarketInquiry(inquiry)
}

func (s *Service) MarketplaceHome(user *model.User) (*MarketHomeView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	slots, _ := s.repo.MarketFeaturedSlots()
	result := &MarketHomeView{Grid: []MarketListingView{}, Requests: []MarketRequestView{}}
	used := make(map[string]bool)
	pickListing := func(slot model.MarketFeaturedSlot, kind model.MarketListingKind) *MarketListingView {
		if slot.ItemKind != model.MarketFeaturedKindListing {
			return nil
		}
		listing, err := s.repo.MarketListing(slot.ItemID)
		if err != nil || listing.Status != model.MarketListingStatusApproved || listing.Kind != kind {
			return nil
		}
		version, err := s.repo.MarketListingCurrentVersion(*listing)
		if err != nil {
			return nil
		}
		if kind == model.MarketListingKindDrama && version.PreviewResourceID == "" {
			return nil
		}
		users := s.marketUsers(listing.SellerID)
		view := s.marketListingView(*listing, user, users, true)
		used[listing.ID] = true
		return &view
	}
	pickRequest := func(slot model.MarketFeaturedSlot) *MarketRequestView {
		if slot.ItemKind != model.MarketFeaturedKindRequest {
			return nil
		}
		request, err := s.repo.MarketRequest(slot.ItemID)
		if err != nil || request.Status != model.MarketRequestStatusApproved {
			return nil
		}
		views, err := s.marketRequestViews(user, []model.MarketRequest{*request}, true)
		if err != nil || len(views) == 0 {
			return nil
		}
		used[request.ID] = true
		return &views[0]
	}
	for _, slot := range slots {
		switch slot.Placement {
		case "hero":
			if result.Hero == nil {
				result.Hero = pickListing(slot, model.MarketListingKindDrama)
			}
		case "rail_script":
			if result.Script == nil {
				result.Script = pickListing(slot, model.MarketListingKindScript)
			}
		case "rail_request":
			if result.Request == nil {
				result.Request = pickRequest(slot)
			}
		}
	}
	if result.Hero == nil || result.Script == nil || result.Request == nil {
		dramas, _, _ := s.repo.MarketListings(repository.MarketListingQuery{Kind: model.MarketListingKindDrama, Status: model.MarketListingStatusApproved, Limit: 10})
		for _, listing := range dramas {
			if used[listing.ID] {
				continue
			}
			version, err := s.repo.MarketListingCurrentVersion(listing)
			if err == nil && version.PreviewResourceID != "" {
				users := s.marketUsers(listing.SellerID)
				view := s.marketListingView(listing, user, users, true)
				result.Hero = &view
				used[listing.ID] = true
				break
			}
		}
		scripts, _, _ := s.repo.MarketListings(repository.MarketListingQuery{Kind: model.MarketListingKindScript, Status: model.MarketListingStatusApproved, Limit: 10})
		for _, listing := range scripts {
			if used[listing.ID] {
				continue
			}
			users := s.marketUsers(listing.SellerID)
			view := s.marketListingView(listing, user, users, true)
			result.Script = &view
			used[listing.ID] = true
			break
		}
		requests, _, _ := s.repo.MarketRequests(repository.MarketRequestQuery{Status: model.MarketRequestStatusApproved, Limit: 10})
		for _, request := range requests {
			if used[request.ID] {
				continue
			}
			views, err := s.marketRequestViews(user, []model.MarketRequest{request}, true)
			if err == nil && len(views) > 0 {
				result.Request = &views[0]
				used[request.ID] = true
				break
			}
		}
	}
	result.Configured = len(slots) > 0
	listings, _, err := s.repo.MarketListings(repository.MarketListingQuery{Status: model.MarketListingStatusApproved, Limit: 24})
	if err != nil {
		return nil, err
	}
	users := s.marketUsers(userIDsOfListings(listings)...)
	for _, listing := range listings {
		if used[listing.ID] {
			continue
		}
		view := s.marketListingView(listing, user, users, false)
		result.Grid = append(result.Grid, view)
		if len(result.Grid) >= 12 {
			break
		}
	}
	requests, _, err := s.repo.MarketRequests(repository.MarketRequestQuery{Status: model.MarketRequestStatusApproved, Limit: 8})
	if err != nil {
		return nil, err
	}
	result.Requests, err = s.marketRequestViews(user, requests, false)
	if err != nil {
		return nil, err
	}
	return result, nil
}
