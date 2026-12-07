package repository

import (
	"errors"
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func newMarketTestRepo(t *testing.T) *Repository {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:market-trade-"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(
		&model.MarketRequest{},
		&model.MarketApplication{},
		&model.MarketOrder{},
		&model.MarketDelivery{},
		&model.MarketLicense{},
		&model.CreditAccount{},
		&model.CreditLedgerEntry{},
	); err != nil {
		t.Fatal(err)
	}
	return New(db)
}

func seedMarketRequest(t *testing.T, repo *Repository, budget int64, buyerAvailable int64) (model.MarketRequest, model.MarketApplication, model.MarketApplication) {
	t.Helper()
	now := time.Now()
	request := model.MarketRequest{
		ID: "request-1", BuyerID: "buyer-1", Status: model.MarketRequestStatusApproved, Version: 1,
		Title: "测试需求", BudgetMicrocredits: budget, DurationDays: 7, CreatedAt: now, UpdatedAt: now,
	}
	first := model.MarketApplication{ID: "application-1", RequestID: request.ID, SellerID: "seller-1", Status: model.MarketApplicationStatusPending, Message: "可做", CreatedAt: now}
	second := model.MarketApplication{ID: "application-2", RequestID: request.ID, SellerID: "seller-2", Status: model.MarketApplicationStatusPending, Message: "也能做", CreatedAt: now}
	if err := repo.db.Create(&request).Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.db.Create(&first).Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.db.Create(&second).Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.db.Create(&model.CreditAccount{UserID: "buyer-1", AvailableMicrocredits: buyerAvailable}).Error; err != nil {
		t.Fatal(err)
	}
	return request, first, second
}

func marketAccount(t *testing.T, repo *Repository, userID string) model.CreditAccount {
	t.Helper()
	var account model.CreditAccount
	if err := repo.db.First(&account, "user_id = ?", userID).Error; err != nil {
		t.Fatal(err)
	}
	return account
}

func marketLedger(t *testing.T, repo *Repository, reference string) model.CreditLedgerEntry {
	t.Helper()
	var entry model.CreditLedgerEntry
	if err := repo.db.First(&entry, "reference_key = ?", reference).Error; err != nil {
		t.Fatalf("ledger %s: %v", reference, err)
	}
	return entry
}

func TestSelectMarketApplicationEscrowsOnce(t *testing.T) {
	repo := newMarketTestRepo(t)
	request, first, _ := seedMarketRequest(t, repo, 30_000_000, 30_000_000)
	now := time.Now()

	order, err := repo.SelectMarketApplication(request.ID, first.ID, "order-1", now)
	if err != nil {
		t.Fatalf("select: %v", err)
	}
	if order.Status != model.MarketOrderStatusPendingDelivery || order.AmountMicrocredits != 30_000_000 {
		t.Fatalf("order = %#v", order)
	}
	account := marketAccount(t, repo, "buyer-1")
	if account.AvailableMicrocredits != 0 || account.ReservedMicrocredits != 30_000_000 {
		t.Fatalf("account = %#v", account)
	}
	ledger := marketLedger(t, repo, "market:escrow:order-1")
	if ledger.ReservedDeltaMicrocredits != 30_000_000 || ledger.AvailableDeltaMicrocredits != -30_000_000 {
		t.Fatalf("ledger = %#v", ledger)
	}

	again, err := repo.SelectMarketApplication(request.ID, first.ID, "order-2", now)
	if err != nil || again.ID != "order-1" {
		t.Fatalf("repeat select = %#v %v", again, err)
	}
	var secondEscrow int64
	if err := repo.db.Model(&model.CreditLedgerEntry{}).Where("reference_key = ?", "market:escrow:order-2").Count(&secondEscrow).Error; err != nil || secondEscrow != 0 {
		t.Fatalf("second escrow count = %d %v", secondEscrow, err)
	}
	var requestRow model.MarketRequest
	if err := repo.db.First(&requestRow, "id = ?", request.ID).Error; err != nil || requestRow.Status != model.MarketRequestStatusAwarded {
		t.Fatalf("request = %#v %v", requestRow, err)
	}
	var rejected model.MarketApplication
	if err := repo.db.First(&rejected, "id = ?", "application-2").Error; err != nil || rejected.Status != model.MarketApplicationStatusRejected {
		t.Fatalf("other application = %#v %v", rejected, err)
	}
}

func TestSelectMarketApplicationRejectsInsufficientCredits(t *testing.T) {
	repo := newMarketTestRepo(t)
	request, first, _ := seedMarketRequest(t, repo, 30_000_000, 10_000_000)
	_, err := repo.SelectMarketApplication(request.ID, first.ID, "order-1", time.Now())
	if !errors.Is(err, ErrInsufficientCredits) {
		t.Fatalf("select error = %v", err)
	}
	var count int64
	if err := repo.db.Model(&model.MarketOrder{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("orders = %d %v", count, err)
	}
	var requestRow model.MarketRequest
	_ = repo.db.First(&requestRow, "id = ?", request.ID).Error
	if requestRow.Status != model.MarketRequestStatusApproved {
		t.Fatalf("request status = %s", requestRow.Status)
	}
}

func TestAcceptMarketOrderSettlesSellerOnce(t *testing.T) {
	repo := newMarketTestRepo(t)
	request, first, _ := seedMarketRequest(t, repo, 30_000_000, 30_000_000)
	now := time.Now()
	if _, err := repo.SelectMarketApplication(request.ID, first.ID, "order-1", now); err != nil {
		t.Fatal(err)
	}
	if _, _, err := repo.DeliverMarketOrder("order-1", "seller-1", model.MarketDeliveryKindText, "初版", "正文", "[]", now); err != nil {
		t.Fatal(err)
	}
	order, err := repo.AcceptMarketOrder("order-1", "buyer-1", now)
	if err != nil || order.Status != model.MarketOrderStatusCompleted {
		t.Fatalf("accept = %#v %v", order, err)
	}
	buyer := marketAccount(t, repo, "buyer-1")
	if buyer.AvailableMicrocredits != 0 || buyer.ReservedMicrocredits != 0 {
		t.Fatalf("buyer = %#v", buyer)
	}
	seller := marketAccount(t, repo, "seller-1")
	if seller.AvailableMicrocredits != 30_000_000 {
		t.Fatalf("seller = %#v", seller)
	}
	if marketLedger(t, repo, "market:settle:order-1").ReservedDeltaMicrocredits != -30_000_000 {
		t.Fatal("settle entry missing")
	}
	if marketLedger(t, repo, "market:income:order-1:settle").AmountMicrocredits != 30_000_000 {
		t.Fatal("income entry missing")
	}
	if _, err := repo.AcceptMarketOrder("order-1", "buyer-1", now); !errors.Is(err, ErrMarketOrderState) {
		t.Fatalf("double accept error = %v", err)
	}
}

func TestPurchaseMarketListingIsIdempotent(t *testing.T) {
	repo := newMarketTestRepo(t)
	if err := repo.db.AutoMigrate(&model.MarketListing{}, &model.MarketListingVersion{}); err != nil {
		t.Fatal(err)
	}
	if err := repo.db.Create(&model.CreditAccount{UserID: "buyer-1", AvailableMicrocredits: 100_000_000}).Error; err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	order := model.MarketOrder{
		ID: "order-1", Kind: model.MarketOrderKindScript, BuyerID: "buyer-1", SellerID: "seller-1",
		ListingID: "listing-1", ListingVersionID: "version-1", AmountMicrocredits: 20_000_000,
		IdempotencyKey: "market-purchase:key-1", CreatedAt: now, UpdatedAt: now,
	}
	license := model.MarketLicense{ID: "license-1", TermsJSON: "{}", SnapshotJSON: "{}"}
	createdOrder, createdLicense, created, err := repo.PurchaseMarketListing(order, license, now)
	if err != nil || !created {
		t.Fatalf("purchase = %#v %v", createdOrder, err)
	}
	if createdLicense.OrderID != "order-1" {
		t.Fatalf("license = %#v", createdLicense)
	}
	if buyer := marketAccount(t, repo, "buyer-1"); buyer.AvailableMicrocredits != 80_000_000 {
		t.Fatalf("buyer = %#v", buyer)
	}
	if marketLedger(t, repo, "market:spend:order-1").AvailableDeltaMicrocredits != -20_000_000 {
		t.Fatal("spend entry missing")
	}

	replayOrder, replayLicense, replayCreated, err := repo.PurchaseMarketListing(order, model.MarketLicense{ID: "license-2", TermsJSON: "{}"}, now)
	if err != nil || replayCreated || replayOrder.ID != "order-1" || replayLicense.ID != "license-1" {
		t.Fatalf("replay = %#v %#v %v %v", replayOrder, replayLicense, replayCreated, err)
	}
	if buyer := marketAccount(t, repo, "buyer-1"); buyer.AvailableMicrocredits != 80_000_000 {
		t.Fatalf("buyer after replay = %#v", buyer)
	}

	second := order
	second.ID, second.IdempotencyKey = "order-2", "market-purchase:key-2"
	if _, _, created, err = repo.PurchaseMarketListing(second, model.MarketLicense{ID: "license-2", TermsJSON: "{}"}, now); err != nil || !created {
		t.Fatalf("second purchase = %v %v", created, err)
	}
	if buyer := marketAccount(t, repo, "buyer-1"); buyer.AvailableMicrocredits != 60_000_000 {
		t.Fatalf("buyer after second purchase = %#v", buyer)
	}

	mismatch := order
	mismatch.AmountMicrocredits = 10_000_000
	if _, _, _, err := repo.PurchaseMarketListing(mismatch, model.MarketLicense{TermsJSON: "{}"}, now); !errors.Is(err, ErrMarketIdempotency) {
		t.Fatalf("mismatch error = %v", err)
	}
}

func TestDisputeResolveRefundOnceAndCancelRelease(t *testing.T) {
	repo := newMarketTestRepo(t)
	request, first, _ := seedMarketRequest(t, repo, 30_000_000, 30_000_000)
	now := time.Now()
	if _, err := repo.SelectMarketApplication(request.ID, first.ID, "order-1", now); err != nil {
		t.Fatal(err)
	}
	if _, _, err := repo.DeliverMarketOrder("order-1", "seller-1", model.MarketDeliveryKindText, "初版", "正文", "[]", now); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.DisputeMarketOrder("order-1", "buyer-1", "不符合需求", now); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.ResolveMarketOrder("order-1", "admin-1", "refund", "材料不符", now); err != nil {
		t.Fatal(err)
	}
	buyer := marketAccount(t, repo, "buyer-1")
	if buyer.AvailableMicrocredits != 30_000_000 || buyer.ReservedMicrocredits != 0 {
		t.Fatalf("buyer after refund = %#v", buyer)
	}
	if marketLedger(t, repo, "market:release:order-1").AvailableDeltaMicrocredits != 30_000_000 {
		t.Fatal("release entry missing")
	}
	if _, err := repo.ResolveMarketOrder("order-1", "admin-1", "refund", "重复处理", now); !errors.Is(err, ErrMarketAlreadySettled) {
		t.Fatalf("double resolve error = %v", err)
	}

	secondRequest := model.MarketRequest{
		ID: "request-2", BuyerID: "buyer-1", Status: model.MarketRequestStatusApproved, Version: 1,
		Title: "取消需求", BudgetMicrocredits: 5_000_000, DurationDays: 3, CreatedAt: now, UpdatedAt: now,
	}
	secondApplication := model.MarketApplication{ID: "application-3", RequestID: secondRequest.ID, SellerID: "seller-1", Status: model.MarketApplicationStatusPending, CreatedAt: now}
	if err := repo.db.Create(&secondRequest).Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.db.Create(&secondApplication).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := repo.SelectMarketApplication(secondRequest.ID, secondApplication.ID, "order-3", now); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CancelMarketOrder("order-3", "buyer-1", "双方协商", now); err != nil {
		t.Fatal(err)
	}
	buyer = marketAccount(t, repo, "buyer-1")
	if buyer.AvailableMicrocredits != 30_000_000 || buyer.ReservedMicrocredits != 0 {
		t.Fatalf("buyer after cancel = %#v", buyer)
	}
	if marketLedger(t, repo, "market:release:order-3").AmountMicrocredits != 5_000_000 {
		t.Fatal("cancel release entry missing")
	}
}

func TestGrantMarketCreditsReplaysWithoutDoubleEntry(t *testing.T) {
	repo := newMarketTestRepo(t)
	now := time.Now()
	account, granted, err := repo.GrantMarketCredits("buyer-1", 10_000_000, "grant-1", "试点额度", now)
	if err != nil || !granted || account.AvailableMicrocredits != 10_000_000 {
		t.Fatalf("grant = %#v %v %v", account, granted, err)
	}
	account, granted, err = repo.GrantMarketCredits("buyer-1", 10_000_000, "grant-1", "试点额度", now)
	if err != nil || granted || account.AvailableMicrocredits != 10_000_000 {
		t.Fatalf("grant replay = %#v %v %v", account, granted, err)
	}
	var count int64
	if err := repo.db.Model(&model.CreditLedgerEntry{}).Where("reference_key = ?", "market:grant:grant-1").Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("grant ledger count = %d %v", count, err)
	}
}
