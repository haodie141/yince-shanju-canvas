package repository

import (
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

var (
	ErrMarketOrderState      = errors.New("交易状态已变化，请刷新后重试")
	ErrMarketIdempotency     = errors.New("重复请求与原订单不一致，请刷新后重试")
	ErrMarketAlreadyAwarded  = errors.New("该需求已选定接单人，不能重复成交")
	ErrMarketAlreadySettled  = errors.New("订单已完成或已退款，不能重复处理")
	ErrMarketOwnTrade        = errors.New("不能与自己进行交易")
	ErrMarketApplicationGone = errors.New("申请已失效")
)

type MarketListingQuery struct {
	Kind     model.MarketListingKind
	Status   model.MarketListingStatus
	SellerID string
	Keyword  string
	Sort     string
	Limit    int
	Offset   int
}

type MarketRequestQuery struct {
	Status  model.MarketRequestStatus
	Keyword string
	BuyerID string
	Limit   int
	Offset  int
}

type MarketOrderQuery struct {
	Kind     model.MarketOrderKind
	Status   model.MarketOrderStatus
	Keyword  string
	BuyerID  string
	SellerID string
	UserID   string
	Disputed bool
	Limit    int
	Offset   int
}

type MarketInquiryQuery struct {
	UserID   string
	SellerID string
	Status   model.MarketInquiryStatus
	Limit    int
	Offset   int
}

func (r *Repository) MarketListing(id string) (*model.MarketListing, error) {
	var item model.MarketListing
	if err := r.db.First(&item, "id = ?", strings.TrimSpace(id)).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketListingVersion(id string) (*model.MarketListingVersion, error) {
	var item model.MarketListingVersion
	if err := r.db.First(&item, "id = ?", strings.TrimSpace(id)).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketListingCurrentVersion(listing model.MarketListing) (*model.MarketListingVersion, error) {
	if listing.CurrentVersionID != "" {
		return r.MarketListingVersion(listing.CurrentVersionID)
	}
	var item model.MarketListingVersion
	err := r.db.Where("listing_id = ? AND status = ?", listing.ID, model.MarketListingStatusApproved).Order("version desc").First(&item).Error
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketListingLatestVersion(listingID string) (*model.MarketListingVersion, error) {
	var item model.MarketListingVersion
	if err := r.db.Where("listing_id = ?", listingID).Order("version desc").First(&item).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketListingVersions(listingID string) ([]model.MarketListingVersion, error) {
	var items []model.MarketListingVersion
	err := r.db.Where("listing_id = ?", listingID).Order("version desc").Find(&items).Error
	return items, err
}

func (r *Repository) MarketListings(query MarketListingQuery) ([]model.MarketListing, int64, error) {
	db := r.marketListingQuery(query)
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var items []model.MarketListing
	err := db.Order(marketListingOrder(query.Sort)).Limit(query.Limit).Offset(query.Offset).Find(&items).Error
	return items, total, err
}

func (r *Repository) marketListingQuery(query MarketListingQuery) *gorm.DB {
	db := r.db.Model(&model.MarketListing{})
	if query.Kind != "" {
		db = db.Where("kind = ?", query.Kind)
	}
	if query.Status != "" {
		if query.Status == model.MarketListingStatusPending {
			// 已通过作品的新版本、下架后的重新提交也必须有待审入口，
			// 因此待审筛选按“存在待审版本”判断，而不是只看作品主状态。
			db = db.Where("status = ? OR EXISTS (SELECT 1 FROM market_listing_versions v WHERE v.listing_id = market_listings.id AND v.status = ?)", query.Status, query.Status)
		} else {
			db = db.Where("status = ?", query.Status)
		}
	}
	if query.SellerID != "" {
		db = db.Where("seller_id = ?", query.SellerID)
	}
	if keyword := strings.ToLower(strings.TrimSpace(query.Keyword)); keyword != "" {
		like := "%" + keyword + "%"
		db = db.Where("LOWER(title) LIKE ? OR LOWER(summary) LIKE ?", like, like)
	}
	return db
}

func marketListingOrder(sort string) string {
	switch sort {
	case "price_asc":
		return "price_microcredits asc, created_at desc"
	case "price_desc":
		return "price_microcredits desc, created_at desc"
	default:
		return "created_at desc"
	}
}

func (r *Repository) MarketRequests(query MarketRequestQuery) ([]model.MarketRequest, int64, error) {
	db := r.db.Model(&model.MarketRequest{})
	if query.Status != "" {
		db = db.Where("status = ?", query.Status)
	}
	if query.BuyerID != "" {
		db = db.Where("buyer_id = ?", query.BuyerID)
	}
	if keyword := strings.ToLower(strings.TrimSpace(query.Keyword)); keyword != "" {
		like := "%" + keyword + "%"
		db = db.Where("LOWER(title) LIKE ? OR LOWER(summary) LIKE ?", like, like)
	}
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var items []model.MarketRequest
	err := db.Order("created_at desc").Limit(query.Limit).Offset(query.Offset).Find(&items).Error
	return items, total, err
}

func (r *Repository) MarketRequest(id string) (*model.MarketRequest, error) {
	var item model.MarketRequest
	if err := r.db.First(&item, "id = ?", strings.TrimSpace(id)).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketApplicationCounts(requestIDs []string) (map[string]int64, error) {
	result := make(map[string]int64, len(requestIDs))
	if len(requestIDs) == 0 {
		return result, nil
	}
	var rows []struct {
		RequestID string
		Total     int64
	}
	if err := r.db.Model(&model.MarketApplication{}).
		Select("request_id, count(*) as total").
		Where("request_id IN ?", requestIDs).
		Group("request_id").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		result[row.RequestID] = row.Total
	}
	return result, nil
}

func (r *Repository) MarketApplications(requestID string) ([]model.MarketApplication, error) {
	var items []model.MarketApplication
	err := r.db.Where("request_id = ?", requestID).Order("created_at asc").Find(&items).Error
	return items, err
}

func (r *Repository) MarketApplication(id string) (*model.MarketApplication, error) {
	var item model.MarketApplication
	if err := r.db.First(&item, "id = ?", strings.TrimSpace(id)).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketApplicationBySeller(requestID, sellerID string) (*model.MarketApplication, error) {
	var item model.MarketApplication
	if err := r.db.First(&item, "request_id = ? AND seller_id = ?", requestID, sellerID).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketOrders(query MarketOrderQuery) ([]model.MarketOrder, int64, error) {
	db := r.db.Model(&model.MarketOrder{})
	if query.Kind != "" {
		db = db.Where("kind = ?", query.Kind)
	}
	if query.Status != "" {
		db = db.Where("status = ?", query.Status)
	}
	if query.BuyerID != "" {
		db = db.Where("buyer_id = ?", query.BuyerID)
	}
	if query.SellerID != "" {
		db = db.Where("seller_id = ?", query.SellerID)
	}
	if query.UserID != "" {
		db = db.Where("buyer_id = ? OR seller_id = ?", query.UserID, query.UserID)
	}
	if query.Disputed {
		db = db.Where("status = ?", model.MarketOrderStatusDisputed)
	}
	if keyword := strings.ToLower(strings.TrimSpace(query.Keyword)); keyword != "" {
		like := "%" + keyword + "%"
		db = db.Where("LOWER(order_no) LIKE ? OR LOWER(id) LIKE ?", like, like)
	}
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var items []model.MarketOrder
	err := db.Order("created_at desc").Limit(query.Limit).Offset(query.Offset).Find(&items).Error
	return items, total, err
}

func (r *Repository) MarketOrder(id string) (*model.MarketOrder, error) {
	var item model.MarketOrder
	if err := r.db.First(&item, "id = ?", strings.TrimSpace(id)).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketOrdersByIDs(ids []string) (map[string]model.MarketOrder, error) {
	result := make(map[string]model.MarketOrder, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	var items []model.MarketOrder
	if err := r.db.Where("id IN ?", ids).Find(&items).Error; err != nil {
		return nil, err
	}
	for _, item := range items {
		result[item.ID] = item
	}
	return result, nil
}

func (r *Repository) MarketOrderByNo(orderNo string) (*model.MarketOrder, error) {
	var item model.MarketOrder
	if err := r.db.First(&item, "order_no = ?", strings.TrimSpace(orderNo)).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketOrderByIdempotency(buyerID, key string) (*model.MarketOrder, error) {
	var item model.MarketOrder
	if err := r.db.First(&item, "buyer_id = ? AND idempotency_key = ?", buyerID, key).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketDeliveries(orderID string) ([]model.MarketDelivery, error) {
	var items []model.MarketDelivery
	err := r.db.Where("order_id = ?", orderID).Order("version asc").Find(&items).Error
	return items, err
}

func (r *Repository) MarketLicenseByOrder(orderID string) (*model.MarketLicense, error) {
	var item model.MarketLicense
	if err := r.db.First(&item, "order_id = ?", orderID).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketLicense(id string) (*model.MarketLicense, error) {
	var item model.MarketLicense
	if err := r.db.First(&item, "id = ?", strings.TrimSpace(id)).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) MarketLicenseForListingBuyer(listingID, buyerID string) (*model.MarketLicense, error) {
	var item model.MarketLicense
	if err := r.db.First(&item, "listing_id = ? AND buyer_id = ?", listingID, buyerID).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) UpdateMarketLicenseImport(licenseID, projectID string, now time.Time) error {
	return r.db.Model(&model.MarketLicense{}).Where("id = ?", licenseID).Updates(map[string]any{
		"import_project_id": projectID, "imported_at": now,
	}).Error
}

func (r *Repository) MarketInquiries(query MarketInquiryQuery) ([]model.MarketInquiry, int64, error) {
	db := r.db.Model(&model.MarketInquiry{})
	if query.UserID != "" {
		db = db.Where("buyer_id = ? OR seller_id = ?", query.UserID, query.UserID)
	}
	if query.SellerID != "" {
		db = db.Where("seller_id = ?", query.SellerID)
	}
	if query.Status != "" {
		db = db.Where("status = ?", query.Status)
	}
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var items []model.MarketInquiry
	err := db.Order("created_at desc").Limit(query.Limit).Offset(query.Offset).Find(&items).Error
	return items, total, err
}

func (r *Repository) MarketInquiry(id string) (*model.MarketInquiry, error) {
	var item model.MarketInquiry
	if err := r.db.First(&item, "id = ?", strings.TrimSpace(id)).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

type MarketLedgerQuery struct {
	OrderNo     string
	UserID      string
	OrderStatus model.MarketOrderStatus
	Limit       int
	Offset      int
}

func (r *Repository) MarketLedgerEntries(query MarketLedgerQuery) ([]model.CreditLedgerEntry, int64, error) {
	db := r.db.Model(&model.CreditLedgerEntry{}).Where("scene = ?", marketLedgerScene)
	if query.UserID != "" {
		db = db.Where("user_id = ?", query.UserID)
	}
	if query.OrderNo != "" {
		var order model.MarketOrder
		if err := r.db.First(&order, "order_no = ?", strings.TrimSpace(query.OrderNo)).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return []model.CreditLedgerEntry{}, 0, nil
			}
			return nil, 0, err
		}
		db = db.Where("market_order_id = ?", order.ID)
	}
	if query.OrderStatus != "" {
		var orderIDs []string
		if err := r.db.Model(&model.MarketOrder{}).Where("status = ?", query.OrderStatus).Pluck("id", &orderIDs).Error; err != nil {
			return nil, 0, err
		}
		if len(orderIDs) == 0 {
			return []model.CreditLedgerEntry{}, 0, nil
		}
		db = db.Where("market_order_id IN ?", orderIDs)
	}
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var items []model.CreditLedgerEntry
	err := db.Order("created_at desc").Limit(query.Limit).Offset(query.Offset).Find(&items).Error
	return items, total, err
}

func (r *Repository) MarketFeaturedSlots() ([]model.MarketFeaturedSlot, error) {
	var items []model.MarketFeaturedSlot
	err := r.db.Order("sort asc, created_at asc").Find(&items).Error
	return items, err
}

func (r *Repository) ReplaceMarketFeaturedSlots(actorID string, slots []model.MarketFeaturedSlot) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("placement <> ''").Delete(&model.MarketFeaturedSlot{}).Error; err != nil {
			return err
		}
		for index := range slots {
			slots[index].ID = newRepositoryID()
			slots[index].CreatedBy = actorID
		}
		if len(slots) == 0 {
			return nil
		}
		return tx.Create(&slots).Error
	})
}
