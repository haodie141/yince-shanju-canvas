package app

import (
	"errors"
	"strings"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func (s *Service) PrepareMarketListingMedia(user *model.User, listingID, versionID, kind string, options ResourceAccessOptions, rangeHeader string) (*ResourceDelivery, error) {
	if user == nil {
		return nil, Unauthorized("请先登录")
	}
	listing, err := s.repo.MarketListing(listingID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, NotFound("作品不存在")
	}
	if err != nil {
		return nil, err
	}
	if listing.Status != model.MarketListingStatusApproved && listing.SellerID != user.ID && user.Role != model.UserRoleAdmin {
		return nil, NotFound("作品不存在或已下架")
	}
	version, err := s.marketListingVersionForMedia(*listing, versionID)
	if err != nil {
		return nil, BadAuthRequest("作品版本不可用")
	}
	resourceID := version.CoverResourceID
	if kind == "preview" {
		resourceID = version.PreviewResourceID
	}
	if strings.TrimSpace(resourceID) == "" {
		return nil, NotFound("媒体不存在")
	}
	return s.prepareMarketResource(resourceID, listing.SellerID, options, rangeHeader)
}

func (s *Service) marketListingVersionForMedia(listing model.MarketListing, versionID string) (*model.MarketListingVersion, error) {
	if strings.TrimSpace(versionID) != "" {
		version, err := s.repo.MarketListingVersion(versionID)
		if err != nil || version.ListingID != listing.ID {
			return nil, gorm.ErrRecordNotFound
		}
		return version, nil
	}
	return s.repo.MarketListingCurrentVersion(listing)
}

func (s *Service) PrepareMarketRequestReference(user *model.User, requestID, resourceID string, options ResourceAccessOptions, rangeHeader string) (*ResourceDelivery, error) {
	if user == nil {
		return nil, Unauthorized("请先登录")
	}
	request, err := s.repo.MarketRequest(requestID)
	if err != nil {
		return nil, NotFound("需求不存在")
	}
	if request.Status != model.MarketRequestStatusApproved && request.BuyerID != user.ID && user.Role != model.UserRoleAdmin {
		return nil, NotFound("需求不存在或未开放")
	}
	refs := decodeMarketJSON[[]MarketReferenceResource](request.ReferenceResourceIDsJSON)
	for _, ref := range refs {
		if ref.ResourceID == resourceID {
			return s.prepareMarketResource(resourceID, request.BuyerID, options, rangeHeader)
		}
	}
	return nil, Forbidden("参考件不可访问")
}

func (s *Service) PrepareMarketDeliveryResource(user *model.User, orderID, deliveryID, resourceID string, options ResourceAccessOptions, rangeHeader string) (*ResourceDelivery, error) {
	if user == nil {
		return nil, Unauthorized("请先登录")
	}
	order, err := s.repo.MarketOrder(orderID)
	if err != nil {
		return nil, NotFound("订单不存在")
	}
	if order.BuyerID != user.ID && order.SellerID != user.ID && user.Role != model.UserRoleAdmin {
		return nil, Forbidden("无权读取该交付文件")
	}
	deliveries, err := s.repo.MarketDeliveries(orderID)
	if err != nil {
		return nil, err
	}
	for _, delivery := range deliveries {
		if delivery.ID != deliveryID {
			continue
		}
		refs := decodeMarketJSON[[]MarketReferenceResource](delivery.ResourceIDsJSON)
		for _, ref := range refs {
			if ref.ResourceID == resourceID {
				return s.prepareMarketResource(resourceID, order.SellerID, options, rangeHeader)
			}
		}
		break
	}
	return nil, Forbidden("交付文件不可访问")
}

func (s *Service) PrepareMarketRightsProof(actor *model.User, listingID, resourceID string, options ResourceAccessOptions, rangeHeader string) (*ResourceDelivery, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	listing, err := s.repo.MarketListing(listingID)
	if err != nil {
		return nil, NotFound("作品不存在")
	}
	versions, err := s.repo.MarketListingVersions(listingID)
	if err != nil {
		return nil, err
	}
	for _, version := range versions {
		refs := decodeMarketJSON[[]MarketReferenceResource](version.RightsProofIDsJSON)
		for _, ref := range refs {
			if ref.ResourceID == resourceID {
				return s.prepareMarketResource(resourceID, listing.SellerID, options, rangeHeader)
			}
		}
	}
	return nil, Forbidden("证明材料不可访问")
}

// prepareMarketResource 以资源实际所有者为授权上下文；调用方必须先完成市场权限校验。
func (s *Service) prepareMarketResource(resourceID, ownerID string, options ResourceAccessOptions, rangeHeader string) (*ResourceDelivery, error) {
	resource, err := s.repo.Resource(resourceID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, NotFound("资源不存在")
	}
	if err != nil {
		return nil, err
	}
	if resource.UserID != ownerID || resource.Status != model.ResourceStatusReady {
		return nil, Forbidden("资源不可访问")
	}
	return s.prepareResourceDelivery(ownerID, resource, options, rangeHeader)
}
