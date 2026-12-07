package repository

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"yingce/backend/internal/model"
)

const marketLedgerScene = "marketplace"

func (r *Repository) SelectMarketApplication(requestID, applicationID, orderID string, now time.Time) (*model.MarketOrder, error) {
	var result model.MarketOrder
	err := r.db.Transaction(func(tx *gorm.DB) error {
		var request model.MarketRequest
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&request, "id = ?", requestID).Error; err != nil {
			return err
		}
		if request.SelectedOrderID != "" {
			return tx.First(&result, "id = ?", request.SelectedOrderID).Error
		}
		if request.Status != model.MarketRequestStatusApproved {
			return ErrMarketOrderState
		}
		var application model.MarketApplication
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&application, "id = ? AND request_id = ?", applicationID, requestID).Error; err != nil {
			return err
		}
		if application.Status != model.MarketApplicationStatusPending {
			return ErrMarketApplicationGone
		}
		order := model.MarketOrder{
			ID:                 orderID,
			OrderNo:            marketOrderNo(now, orderID),
			Kind:               model.MarketOrderKindRequest,
			Status:             model.MarketOrderStatusPendingDelivery,
			BuyerID:            request.BuyerID,
			SellerID:           application.SellerID,
			RequestID:          request.ID,
			AmountMicrocredits: request.BudgetMicrocredits,
			IdempotencyKey:     "market-request:" + request.ID,
			CreatedAt:          now,
			UpdatedAt:          now,
		}
		order.SnapshotJSON = orderSnapshot(request, application)
		if order.BuyerID == order.SellerID {
			return ErrMarketOwnTrade
		}
		if err := tx.Create(&order).Error; err != nil {
			if errors.Is(err, gorm.ErrDuplicatedKey) {
				return tx.First(&result, "buyer_id = ? AND idempotency_key = ?", order.BuyerID, order.IdempotencyKey).Error
			}
			return err
		}
		if err := reserveMarketCredits(tx, order.BuyerID, order.AmountMicrocredits, order.ID, "制作需求接单冻结", now); err != nil {
			return err
		}
		if err := tx.Model(&model.MarketApplication{}).Where("id = ?", application.ID).Updates(map[string]any{
			"status": model.MarketApplicationStatusSelected, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.MarketApplication{}).
			Where("request_id = ? AND id <> ? AND status = ?", request.ID, application.ID, model.MarketApplicationStatusPending).
			Updates(map[string]any{"status": model.MarketApplicationStatusRejected, "updated_at": now}).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.MarketRequest{}).Where("id = ?", request.ID).Updates(map[string]any{
			"status": model.MarketRequestStatusAwarded, "selected_order_id": order.ID, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		result = order
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

func (r *Repository) PurchaseMarketListing(order model.MarketOrder, license model.MarketLicense, now time.Time) (*model.MarketOrder, *model.MarketLicense, bool, error) {
	if order.BuyerID == order.SellerID {
		return nil, nil, false, ErrMarketOwnTrade
	}
	var savedOrder model.MarketOrder
	var savedLicense model.MarketLicense
	created := false
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if existing, err := marketOrderByIdempotency(tx, order.BuyerID, order.IdempotencyKey); err == nil {
			if existing.Kind != order.Kind || existing.ListingID != order.ListingID || existing.ListingVersionID != order.ListingVersionID || existing.AmountMicrocredits != order.AmountMicrocredits {
				return ErrMarketIdempotency
			}
			savedOrder = *existing
			var existingLicense model.MarketLicense
			if err := tx.First(&existingLicense, "order_id = ?", existing.ID).Error; err != nil {
				return err
			}
			savedLicense = existingLicense
			return nil
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		order.Status = model.MarketOrderStatusCompleted
		order.AcceptedAt = &now
		order.SettledAt = &now
		if strings.TrimSpace(order.OrderNo) == "" {
			order.OrderNo = marketOrderNo(now, order.ID)
		}
		order.CreatedAt = now
		order.UpdatedAt = now
		if err := spendMarketCredits(tx, order.BuyerID, order.SellerID, order.AmountMicrocredits, order.ID, "市场授权购买", now); err != nil {
			return err
		}
		if err := tx.Create(&order).Error; err != nil {
			return err
		}
		license.OrderID = order.ID
		license.BuyerID = order.BuyerID
		license.SellerID = order.SellerID
		license.ListingID = order.ListingID
		license.ListingVersionID = order.ListingVersionID
		license.CreatedAt = now
		if err := tx.Create(&license).Error; err != nil {
			return err
		}
		savedOrder, savedLicense, created = order, license, true
		return nil
	})
	if err != nil {
		return nil, nil, false, err
	}
	return &savedOrder, &savedLicense, created, nil
}

func (r *Repository) DeliverMarketOrder(orderID, sellerID string, kind model.MarketDeliveryKind, note, content, resourceIDsJSON string, now time.Time) (*model.MarketDelivery, *model.MarketOrder, error) {
	var delivery model.MarketDelivery
	var order model.MarketOrder
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, "id = ?", orderID).Error; err != nil {
			return err
		}
		if order.SellerID != sellerID {
			return ErrMarketOrderState
		}
		if order.Status != model.MarketOrderStatusPendingDelivery && order.Status != model.MarketOrderStatusRevision {
			return ErrMarketOrderState
		}
		version := order.DeliveryCount + 1
		delivery = model.MarketDelivery{ID: newRepositoryID(), OrderID: orderID, Version: version, Kind: kind, Note: note, Content: content, ResourceIDsJSON: resourceIDsJSON, CreatedBy: sellerID, CreatedAt: now}
		if err := tx.Create(&delivery).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.MarketOrder{}).Where("id = ?", orderID).Updates(map[string]any{
			"status": model.MarketOrderStatusPendingAcceptance, "delivery_count": version, "revision_note": "", "updated_at": now,
		}).Error; err != nil {
			return err
		}
		order.Status, order.DeliveryCount = model.MarketOrderStatusPendingAcceptance, version
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	return &delivery, &order, nil
}

func (r *Repository) AcceptMarketOrder(orderID, buyerID string, now time.Time) (*model.MarketOrder, error) {
	var order model.MarketOrder
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, "id = ?", orderID).Error; err != nil {
			return err
		}
		if order.BuyerID != buyerID || order.Status != model.MarketOrderStatusPendingAcceptance {
			return ErrMarketOrderState
		}
		if err := settleMarketCredits(tx, order.BuyerID, order.SellerID, order.AmountMicrocredits, order.ID, now); err != nil {
			return err
		}
		if err := tx.Model(&model.MarketOrder{}).Where("id = ?", order.ID).Updates(map[string]any{
			"status": model.MarketOrderStatusCompleted, "accepted_at": now, "settled_at": now, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		order.Status, order.AcceptedAt, order.SettledAt = model.MarketOrderStatusCompleted, &now, &now
		return nil
	})
	return &order, err
}

func (r *Repository) RequestRevisionMarketOrder(orderID, buyerID, note string, now time.Time) (*model.MarketOrder, error) {
	var order model.MarketOrder
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, "id = ?", orderID).Error; err != nil {
			return err
		}
		if order.BuyerID != buyerID || order.Status != model.MarketOrderStatusPendingAcceptance {
			return ErrMarketOrderState
		}
		if err := tx.Model(&model.MarketOrder{}).Where("id = ?", order.ID).Updates(map[string]any{
			"status": model.MarketOrderStatusRevision, "revision_note": note, "revision_requested_at": now, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		order.Status, order.RevisionNote, order.RevisionRequestedAt = model.MarketOrderStatusRevision, note, &now
		return nil
	})
	return &order, err
}

// CancelMarketOrder 在交付前释放冻结额度；已验收或已完成订单不能通过普通取消路径退款。
func (r *Repository) CancelMarketOrder(orderID, actorID, reason string, now time.Time) (*model.MarketOrder, error) {
	var order model.MarketOrder
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, "id = ?", orderID).Error; err != nil {
			return err
		}
		if order.BuyerID != actorID && order.SellerID != actorID {
			return ErrMarketOrderState
		}
		if order.Status != model.MarketOrderStatusPendingDelivery && order.Status != model.MarketOrderStatusRevision {
			return ErrMarketOrderState
		}
		if err := releaseMarketCredits(tx, order.BuyerID, order.AmountMicrocredits, order.ID, "订单取消释放", now); err != nil {
			return err
		}
		if err := tx.Model(&model.MarketOrder{}).Where("id = ?", order.ID).Updates(map[string]any{
			"status": model.MarketOrderStatusCancelled, "cancelled_at": now, "resolution_note": reason, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		order.Status, order.CancelledAt, order.ResolutionNote = model.MarketOrderStatusCancelled, &now, reason
		return nil
	})
	return &order, err
}

func (r *Repository) DisputeMarketOrder(orderID, actorID, reason string, now time.Time) (*model.MarketOrder, error) {
	var order model.MarketOrder
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, "id = ?", orderID).Error; err != nil {
			return err
		}
		if order.BuyerID != actorID && order.SellerID != actorID {
			return ErrMarketOrderState
		}
		if order.Status != model.MarketOrderStatusPendingDelivery && order.Status != model.MarketOrderStatusPendingAcceptance && order.Status != model.MarketOrderStatusRevision {
			return ErrMarketOrderState
		}
		if err := tx.Model(&model.MarketOrder{}).Where("id = ?", order.ID).Updates(map[string]any{
			"status": model.MarketOrderStatusDisputed, "dispute_reason": reason, "dispute_opened_by": actorID, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		order.Status, order.DisputeReason, order.DisputeOpenedBy = model.MarketOrderStatusDisputed, reason, actorID
		return nil
	})
	return &order, err
}

// ResolveMarketOrder 仅处理争议订单；settle 结算给卖方，refund 退回买方。
// 状态变化、余额变化与流水在同一事务内完成，重复处理会因状态冲突失败。
func (r *Repository) ResolveMarketOrder(orderID, adminID, action, note string, now time.Time) (*model.MarketOrder, error) {
	var order model.MarketOrder
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&order, "id = ?", orderID).Error; err != nil {
			return err
		}
		if order.Status != model.MarketOrderStatusDisputed {
			return ErrMarketAlreadySettled
		}
		var next model.MarketOrderStatus
		switch action {
		case "settle":
			if err := settleMarketCredits(tx, order.BuyerID, order.SellerID, order.AmountMicrocredits, order.ID, now); err != nil {
				return err
			}
			next = model.MarketOrderStatusCompleted
		case "refund":
			if err := releaseMarketCredits(tx, order.BuyerID, order.AmountMicrocredits, order.ID, "争议退款", now); err != nil {
				return err
			}
			next = model.MarketOrderStatusRefunded
		default:
			return ErrMarketOrderState
		}
		updates := map[string]any{
			"status": next, "resolution_action": action, "resolution_note": note, "resolved_by": adminID,
			"resolved_at": now, "updated_at": now,
		}
		if next == model.MarketOrderStatusCompleted {
			updates["settled_at"] = now
		} else {
			updates["refunded_at"] = now
		}
		if err := tx.Model(&model.MarketOrder{}).Where("id = ?", order.ID).Updates(updates).Error; err != nil {
			return err
		}
		order.Status, order.ResolutionAction, order.ResolutionNote, order.ResolvedBy, order.ResolvedAt = next, action, note, adminID, &now
		return nil
	})
	return &order, err
}

func (r *Repository) SaveMarketListing(listing *model.MarketListing, version *model.MarketListingVersion) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Save(listing).Error; err != nil {
			return err
		}
		return tx.Create(version).Error
	})
}

func (r *Repository) SaveMarketRequest(request *model.MarketRequest) error {
	return r.db.Save(request).Error
}

func (r *Repository) SaveMarketApplication(application *model.MarketApplication) error {
	return r.db.Create(application).Error
}

func (r *Repository) SaveMarketInquiry(inquiry *model.MarketInquiry) error {
	return r.db.Save(inquiry).Error
}

// ReviewMarketListing 只审核一个上架版本。通过后把它设为当前版本；
// 退回时已有通过版本继续对外展示，没有通过版本的作品回到 rejected。
func (r *Repository) ReviewMarketListing(listingID, versionID, decision, reviewerID, note string, now time.Time) (*model.MarketListing, error) {
	var listing model.MarketListing
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&listing, "id = ?", listingID).Error; err != nil {
			return err
		}
		var version model.MarketListingVersion
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&version, "id = ? AND listing_id = ?", versionID, listingID).Error; err != nil {
			return err
		}
		if version.Status != model.MarketListingStatusPending {
			return ErrMarketOrderState
		}
		updates := map[string]any{"status": decision, "review_note": note, "reviewed_by": reviewerID, "reviewed_at": now, "updated_at": now}
		if err := tx.Model(&model.MarketListingVersion{}).Where("id = ?", version.ID).Updates(updates).Error; err != nil {
			return err
		}
		if decision == string(model.MarketListingStatusApproved) {
			listing.CurrentVersionID = version.ID
			listing.Status = model.MarketListingStatusApproved
			listing.Title, listing.Summary = version.Title, version.Summary
			listing.CoverResourceID, listing.PreviewResourceID = version.CoverResourceID, version.PreviewResourceID
			if listing.Kind == model.MarketListingKindScript {
				listing.LicenseKind = "non_exclusive"
			} else {
				listing.LicenseKind = "inquiry"
			}
			listing.PriceMicrocredits = version.PriceMicrocredits
			listing.UpdatedAt = now
			if err := tx.Model(&model.MarketListing{}).Where("id = ?", listing.ID).Updates(map[string]any{
				"current_version_id": listing.CurrentVersionID, "status": listing.Status, "title": listing.Title, "summary": listing.Summary,
				"cover_resource_id": listing.CoverResourceID, "preview_resource_id": listing.PreviewResourceID,
				"license_kind": listing.LicenseKind, "price_microcredits": listing.PriceMicrocredits, "updated_at": now,
			}).Error; err != nil {
				return err
			}
			return tx.First(&listing, "id = ?", listing.ID).Error
		}
		if listing.CurrentVersionID == "" {
			if err := tx.Model(&model.MarketListing{}).Where("id = ?", listing.ID).Updates(map[string]any{
				"status": model.MarketListingStatusRejected, "updated_at": now,
			}).Error; err != nil {
				return err
			}
			listing.Status = model.MarketListingStatusRejected
		}
		return tx.First(&listing, "id = ?", listing.ID).Error
	})
	return &listing, err
}

func (r *Repository) OfflineMarketListing(listingID, adminID, reason string, now time.Time) (*model.MarketListing, error) {
	var listing model.MarketListing
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&listing, "id = ?", listingID).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.MarketListing{}).Where("id = ?", listing.ID).Updates(map[string]any{
			"status": model.MarketListingStatusOffline, "offline_reason": reason, "offline_by": adminID, "offline_at": now, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		listing.Status, listing.OfflineReason, listing.OfflineBy, listing.OfflineAt = model.MarketListingStatusOffline, reason, adminID, &now
		return nil
	})
	return &listing, err
}

func (r *Repository) ReviewMarketRequest(requestID, decision, reviewerID, note string, now time.Time) (*model.MarketRequest, error) {
	var request model.MarketRequest
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&request, "id = ?", requestID).Error; err != nil {
			return err
		}
		if request.Status != model.MarketRequestStatusPending {
			return ErrMarketOrderState
		}
		if err := tx.Model(&model.MarketRequest{}).Where("id = ?", request.ID).Updates(map[string]any{
			"status": decision, "review_note": note, "reviewed_by": reviewerID, "reviewed_at": now, "updated_at": now,
		}).Error; err != nil {
			return err
		}
		request.Status = model.MarketRequestStatus(decision)
		return tx.First(&request, "id = ?", request.ID).Error
	})
	return &request, err
}

func decodeRepositoryJSON(raw string, target any) error {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	return json.Unmarshal([]byte(raw), target)
}

func (r *Repository) GrantMarketCredits(userID string, amount int64, grantID, reason string, now time.Time) (*model.CreditAccount, bool, error) {
	if amount <= 0 {
		return nil, false, ErrInsufficientCredits
	}
	var account model.CreditAccount
	granted := false
	err := r.db.Transaction(func(tx *gorm.DB) error {
		account = model.CreditAccount{UserID: userID}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&account).Error; err != nil {
			return err
		}
		reference := "market:grant:" + grantID
		entry := model.CreditLedgerEntry{
			ID: newRepositoryID(), UserID: userID, Type: model.CreditLedgerMarketGrant, AmountMicrocredits: amount,
			ReferenceKey: &reference, Scene: marketLedgerScene, Note: reason,
		}
		created := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "reference_key"}}, DoNothing: true}).Create(&entry)
		if created.Error != nil {
			return created.Error
		}
		if created.RowsAffected == 0 {
			return tx.First(&account, "user_id = ?", userID).Error
		}
		granted = true
		if err := tx.Model(&model.CreditAccount{}).Where("user_id = ?", userID).Updates(map[string]any{
			"available_microcredits": gorm.Expr("available_microcredits + ?", amount),
			"version":                gorm.Expr("version + 1"),
			"updated_at":             now,
		}).Error; err != nil {
			return err
		}
		if err := tx.First(&account, "user_id = ?", userID).Error; err != nil {
			return err
		}
		return tx.Model(&entry).Updates(map[string]any{
			"available_delta_microcredits": amount,
			"available_after_microcredits": account.AvailableMicrocredits,
			"reserved_after_microcredits":  account.ReservedMicrocredits,
		}).Error
	})
	return &account, granted, err
}

func marketOrderByIdempotency(tx *gorm.DB, buyerID, key string) (*model.MarketOrder, error) {
	var item model.MarketOrder
	if err := tx.First(&item, "buyer_id = ? AND idempotency_key = ?", buyerID, key).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func ensureCreditAccount(tx *gorm.DB, userID string) error {
	account := model.CreditAccount{UserID: userID}
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&account).Error
}

func reserveMarketCredits(tx *gorm.DB, userID string, amount int64, orderID, note string, now time.Time) error {
	if amount <= 0 {
		return ErrInsufficientCredits
	}
	if err := ensureCreditAccount(tx, userID); err != nil {
		return err
	}
	updated := tx.Model(&model.CreditAccount{}).
		Where("user_id = ? AND available_microcredits >= ?", userID, amount).
		Updates(map[string]any{
			"available_microcredits": gorm.Expr("available_microcredits - ?", amount),
			"reserved_microcredits":  gorm.Expr("reserved_microcredits + ?", amount),
			"version":                gorm.Expr("version + 1"),
			"updated_at":             now,
		})
	if updated.Error != nil {
		return updated.Error
	}
	if updated.RowsAffected != 1 {
		return ErrInsufficientCredits
	}
	var account model.CreditAccount
	if err := tx.First(&account, "user_id = ?", userID).Error; err != nil {
		return err
	}
	reference := "market:escrow:" + orderID
	return tx.Create(&model.CreditLedgerEntry{
		ID: newRepositoryID(), UserID: userID, Type: model.CreditLedgerMarketEscrow, AmountMicrocredits: 0,
		AvailableDeltaMicrocredits: -amount, ReservedDeltaMicrocredits: amount,
		AvailableAfterMicrocredits: account.AvailableMicrocredits, ReservedAfterMicrocredits: account.ReservedMicrocredits,
		MarketOrderID: orderID, ReferenceKey: &reference, Scene: marketLedgerScene, Note: note,
	}).Error
}

// settleMarketCredits 消耗买方冻结额度并给卖方入账；调用方必须已校验订单状态。
func settleMarketCredits(tx *gorm.DB, buyerID, sellerID string, amount int64, orderID string, now time.Time) error {
	nothing := tx.Model(&model.CreditAccount{}).
		Where("user_id = ? AND reserved_microcredits >= ?", buyerID, amount).
		Updates(map[string]any{
			"reserved_microcredits": gorm.Expr("reserved_microcredits - ?", amount),
			"version":               gorm.Expr("version + 1"),
			"updated_at":            now,
		})
	if nothing.Error != nil {
		return nothing.Error
	}
	if nothing.RowsAffected != 1 {
		return ErrMarketOrderState
	}
	if err := ensureCreditAccount(tx, sellerID); err != nil {
		return err
	}
	if err := tx.Model(&model.CreditAccount{}).Where("user_id = ?", sellerID).Updates(map[string]any{
		"available_microcredits": gorm.Expr("available_microcredits + ?", amount),
		"version":                gorm.Expr("version + 1"),
		"updated_at":             now,
	}).Error; err != nil {
		return err
	}
	var buyer, seller model.CreditAccount
	if err := tx.First(&buyer, "user_id = ?", buyerID).Error; err != nil {
		return err
	}
	if err := tx.First(&seller, "user_id = ?", sellerID).Error; err != nil {
		return err
	}
	settleRef, incomeRef := "market:settle:"+orderID, "market:income:"+orderID+":settle"
	if err := tx.Create(&model.CreditLedgerEntry{
		ID: newRepositoryID(), UserID: buyerID, Type: model.CreditLedgerMarketSettle, AmountMicrocredits: 0,
		ReservedDeltaMicrocredits:  -amount,
		AvailableAfterMicrocredits: buyer.AvailableMicrocredits, ReservedAfterMicrocredits: buyer.ReservedMicrocredits,
		MarketOrderID: orderID, ReferenceKey: &settleRef, Scene: marketLedgerScene, Note: "验收通过，冻结额度结算",
	}).Error; err != nil {
		return err
	}
	return tx.Create(&model.CreditLedgerEntry{
		ID: newRepositoryID(), UserID: sellerID, Type: model.CreditLedgerMarketIncome, AmountMicrocredits: amount,
		AvailableDeltaMicrocredits: amount,
		AvailableAfterMicrocredits: seller.AvailableMicrocredits, ReservedAfterMicrocredits: seller.ReservedMicrocredits,
		MarketOrderID: orderID, ReferenceKey: &incomeRef, Scene: marketLedgerScene, Note: "交易收入",
	}).Error
}

func releaseMarketCredits(tx *gorm.DB, buyerID string, amount int64, orderID, note string, now time.Time) error {
	updated := tx.Model(&model.CreditAccount{}).
		Where("user_id = ? AND reserved_microcredits >= ?", buyerID, amount).
		Updates(map[string]any{
			"reserved_microcredits":  gorm.Expr("reserved_microcredits - ?", amount),
			"available_microcredits": gorm.Expr("available_microcredits + ?", amount),
			"version":                gorm.Expr("version + 1"),
			"updated_at":             now,
		})
	if updated.Error != nil {
		return updated.Error
	}
	if updated.RowsAffected != 1 {
		return ErrMarketOrderState
	}
	var account model.CreditAccount
	if err := tx.First(&account, "user_id = ?", buyerID).Error; err != nil {
		return err
	}
	reference := "market:release:" + orderID
	return tx.Create(&model.CreditLedgerEntry{
		ID: newRepositoryID(), UserID: buyerID, Type: model.CreditLedgerMarketRelease, AmountMicrocredits: amount,
		AvailableDeltaMicrocredits: amount, ReservedDeltaMicrocredits: -amount,
		AvailableAfterMicrocredits: account.AvailableMicrocredits, ReservedAfterMicrocredits: account.ReservedMicrocredits,
		MarketOrderID: orderID, ReferenceKey: &reference, Scene: marketLedgerScene, Note: note,
	}).Error
}

// spendMarketCredits 用于数字品即时成交：买方可用额度直接扣减，卖方同事务入账。
func spendMarketCredits(tx *gorm.DB, buyerID, sellerID string, amount int64, orderID, note string, now time.Time) error {
	if amount <= 0 {
		return ErrInsufficientCredits
	}
	if err := ensureCreditAccount(tx, buyerID); err != nil {
		return err
	}
	debited := tx.Model(&model.CreditAccount{}).
		Where("user_id = ? AND available_microcredits >= ?", buyerID, amount).
		Updates(map[string]any{
			"available_microcredits": gorm.Expr("available_microcredits - ?", amount),
			"version":                gorm.Expr("version + 1"),
			"updated_at":             now,
		})
	if debited.Error != nil {
		return debited.Error
	}
	if debited.RowsAffected != 1 {
		return ErrInsufficientCredits
	}
	if err := ensureCreditAccount(tx, sellerID); err != nil {
		return err
	}
	if err := tx.Model(&model.CreditAccount{}).Where("user_id = ?", sellerID).Updates(map[string]any{
		"available_microcredits": gorm.Expr("available_microcredits + ?", amount),
		"version":                gorm.Expr("version + 1"),
		"updated_at":             now,
	}).Error; err != nil {
		return err
	}
	var buyer, seller model.CreditAccount
	if err := tx.First(&buyer, "user_id = ?", buyerID).Error; err != nil {
		return err
	}
	if err := tx.First(&seller, "user_id = ?", sellerID).Error; err != nil {
		return err
	}
	spendRef, incomeRef := "market:spend:"+orderID, "market:income:"+orderID
	if err := tx.Create(&model.CreditLedgerEntry{
		ID: newRepositoryID(), UserID: buyerID, Type: model.CreditLedgerMarketSpend, AmountMicrocredits: -amount,
		AvailableDeltaMicrocredits: -amount,
		AvailableAfterMicrocredits: buyer.AvailableMicrocredits, ReservedAfterMicrocredits: buyer.ReservedMicrocredits,
		MarketOrderID: orderID, ReferenceKey: &spendRef, Scene: marketLedgerScene, Note: note,
	}).Error; err != nil {
		return err
	}
	return tx.Create(&model.CreditLedgerEntry{
		ID: newRepositoryID(), UserID: sellerID, Type: model.CreditLedgerMarketIncome, AmountMicrocredits: amount,
		AvailableDeltaMicrocredits: amount,
		AvailableAfterMicrocredits: seller.AvailableMicrocredits, ReservedAfterMicrocredits: seller.ReservedMicrocredits,
		MarketOrderID: orderID, ReferenceKey: &incomeRef, Scene: marketLedgerScene, Note: "作品授权收入",
	}).Error
}

func marketOrderNo(now time.Time, seed string) string {
	suffix := strings.ToUpper(strings.ReplaceAll(seed, "-", ""))
	if len(suffix) > 8 {
		suffix = suffix[:8]
	}
	if suffix == "" {
		suffix = fmt.Sprintf("%06d", now.UnixNano()%1000000)
	}
	return "MK" + now.Format("20060102150405") + suffix
}

func orderSnapshot(request model.MarketRequest, application model.MarketApplication) string {
	return fmt.Sprintf(`{"requestId":%q,"title":%q,"buyerId":%q,"sellerId":%q,"budgetMicrocredits":%d,"durationDays":%d,"deliverableSpec":%q,"revisionScope":%q,"applicationMessage":%q}`,
		request.ID, request.Title, request.BuyerID, application.SellerID, request.BudgetMicrocredits, request.DurationDays, request.DeliverableSpec, request.RevisionScope, application.Message)
}
